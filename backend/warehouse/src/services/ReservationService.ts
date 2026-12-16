import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { calculateAvailableQuantity, findShortages } from '../lib/stock.js';
import { formatReservationRef } from '../lib/reservations.js';
import { onlyProductList } from '../lib/productList.js';
import { outboxEntry, outboxService } from './OutboxService.js';
import type { BlanksShipmentBooking, SentToPrintData } from './partnerClients.js';
import { bookingProductType, bookingSize, bookingWeightKg, type PickedBlank } from '../lib/blanksShipment.js';

export interface OrderLineInput {
  line_number: number;
  sku: string;
  quantity: number;
}

// The result of 'Sent to print', so the page can show what happened
export interface SentToPrintResult {
  reservations: Awaited<ReturnType<ReservationService['getReservations']>>;
  dhlBooked: boolean; // DHL will bring the blanks to printing, and tells printing when they are delivered
  dhlShipmentId?: string | null;
  dhlError?: string;
  dhlRetrying: boolean; // the booking waits in the outbox; false when there is no booking to send (no weight)
  controlTowerNotified: boolean;
  controlTowerError?: string;
}

// Every reservation is returned together with the SKU of its product
const withSku = { stock: { select: { sku: true } } };

// Prisma's error code for a unique constraint violation
function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';
}

export class ReservationService {
  // POST /api/reservations (WH-04, use case "Check & reserve stock for order").
  // All lines of the order are reserved together, or none. Everything happens in one database transaction,
  // so no other order can take the stock between the check and the update, and a failure changes nothing.
  async reserveOrder(orderNumber: string, lines: OrderLineInput[]) {
    try {
      return await prisma.$transaction(async (tx) => {
        // Step 5: an order is reserved once
        const existing = await tx.reservation.findFirst({ where: { orderNumber } });
        if (existing) {
          throw new AppError(409, 'DUPLICATE', `Order ${orderNumber} already has reservations`);
        }

        // Step 3: every SKU must exist and be on the client's fixed product list (B4, WH-01)
        const skus = [...new Set(lines.map((line) => line.sku))];
        const products = onlyProductList(await tx.inventory.findMany({ where: { sku: { in: skus } } }));
        const productBySku = new Map(products.map((product) => [product.sku, product]));
        const unknownLines = lines
          .map((line, index) => ({ line, index }))
          .filter(({ line }) => !productBySku.has(line.sku));
        if (unknownLines.length > 0) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'One or more order lines have a SKU that is not on the product list',
            unknownLines.map(({ line, index }) => ({ field: `data.lines.${index}.sku`, message: `SKU ${line.sku} is not on the product list` })),
          );
        }

        // Step 6, no split orders: if any SKU is short, the whole order is rejected and nothing is reserved
        const availableBySku = new Map(products.map((product) => [
          product.sku,
          calculateAvailableQuantity(product.quantityOnHand, product.quantityReserved),
        ]));
        const shortages = findShortages(lines, availableBySku);
        if (shortages.length > 0) {
          throw new AppError(
            409,
            'INSUFFICIENT_STOCK',
            `Not enough stock for ${shortages.map((shortage) => shortage.sku).join(', ')}`,
            shortages,
          );
        }

        // Reference numbers continue after the highest reservation so far: RES-000001, RES-000002, ...
        const highest = await tx.reservation.aggregate({ _max: { id: true } });
        const firstNumber = (highest._max.id ?? 0) + 1;

        // Step 7: one reservation per line; quantity_reserved goes up, so available stock goes down
        const reservations = [];
        for (const [index, line] of lines.entries()) {
          const product = productBySku.get(line.sku)!;
          reservations.push(await tx.reservation.create({
            data: {
              reservationRef: formatReservationRef(firstNumber + index),
              orderNumber,
              lineNumber: line.line_number,
              stockId: product.id,
              quantity: line.quantity,
              status: 'reserved',
            },
            include: withSku,
          }));
          await tx.inventory.update({
            where: { id: product.id },
            data: { quantityReserved: { increment: line.quantity } },
          });
        }
        return reservations;
      });
    } catch (error) {
      // The same order arrived twice at the same moment: the other request reserved it first
      if (isUniqueViolation(error)) {
        throw new AppError(409, 'DUPLICATE', `Order ${orderNumber} already has reservations`);
      }
      throw error;
    }
  }

  // DELETE /api/reservations/{reservation_ref} (WH-04): gives the stock of one order line back.
  // Returns the stock_id whose available stock went up, or null when nothing changed.
  async releaseReservation(reservationRef: string): Promise<number | null> {
    return prisma.$transaction(async (tx) => {
      const reservation = await tx.reservation.findUnique({ where: { reservationRef } });
      if (!reservation) {
        throw new AppError(404, 'NOT_FOUND', `Reservation ${reservationRef} does not exist`);
      }
      // Releasing twice is not an error: the result is the same
      if (reservation.status === 'released') return null;
      // Picked blanks already left for printing; their stock cannot come back this way
      if (reservation.status === 'picked') {
        throw new AppError(
          409,
          'INVALID_STATUS',
          `Reservation ${reservationRef} has status picked; only a reserved line can be released`,
        );
      }

      await tx.reservation.update({ where: { id: reservation.id }, data: { status: 'released' } });
      // quantity_reserved goes down, so the stock is available again
      await tx.inventory.update({
        where: { id: reservation.stockId },
        data: { quantityReserved: { decrement: reservation.quantity } },
      });
      return reservation.stockId;
    });
  }

  // GET /api/reservations (WH-15): the reservations of one order, or of all orders when no order number is given.
  // Newest order first; within an order by line number.
  async getReservations(orderNumber?: string) {
    return prisma.reservation.findMany({
      where: orderNumber ? { orderNumber } : {},
      include: withSku,
      orderBy: [{ orderNumber: 'desc' }, { lineNumber: 'asc' }],
    });
  }

  // The 'Sent to print' button (WH-09, T17).
  // 1. In one transaction: every reserved line of the order becomes picked, a SHIPMENT movement is written,
  //    and quantity_on_hand and quantity_reserved go down by the same amount (warehouse ERD, "Reservations").
  //    In the same transaction the outbox gets one DHL booking for the order's blanks, from the warehouse to printing
  //    (leg warehouse_to_printing), and sent_to_print for the control tower (S3-13). When DHL delivers the parcel,
  //    DHL tells printing the blanks are ready; the warehouse no longer calls printing itself.
  // 2. Then both messages are sent. When a partner cannot be reached, the blanks stay picked, the page shows a
  //    warning and the outbox keeps sending the message until it arrives.
  async sendOrderToPrint(orderNumber: string, operatorId: string | null): Promise<SentToPrintResult> {
    const { outgoing, dhlProblem } = await prisma.$transaction(async (tx) => {
      const lines = await tx.reservation.findMany({ where: { orderNumber } });
      if (lines.length === 0) {
        throw new AppError(404, 'NOT_FOUND', `Order ${orderNumber} has no reservations`);
      }

      const toPick = lines.filter((line) => line.status === 'reserved');
      if (toPick.length === 0) {
        const alreadyPicked = lines.some((line) => line.status === 'picked');
        throw new AppError(
          409,
          alreadyPicked ? 'DUPLICATE' : 'INVALID_STATUS',
          alreadyPicked
            ? `Order ${orderNumber} was already sent to print`
            : `Order ${orderNumber} has no reserved lines left (all released)`,
        );
      }

      for (const line of toPick) {
        await tx.reservation.update({ where: { id: line.id }, data: { status: 'picked' } });
        await tx.inventory.update({
          where: { id: line.stockId },
          data: {
            quantityOnHand: { decrement: line.quantity },
            quantityReserved: { decrement: line.quantity },
          },
        });
        await tx.stockMovement.create({
          data: {
            stockId: line.stockId,
            movementType: 'SHIPMENT',
            quantityChange: -line.quantity,
            orderNumber,
            operatorId,
          },
        });
      }

      // What DHL needs to know about the parcel: the products, sizes and weights of the picked blanks
      const products = await tx.inventory.findMany({ where: { id: { in: toPick.map((line) => line.stockId) } } });
      const picked = toPick.map((line): PickedBlank => {
        const product = products.find((p) => p.id === line.stockId);
        return {
          productName: product?.productName ?? 'Blank',
          size: product?.size ?? null,
          quantity: line.quantity,
          weightGrams: product?.weightGrams ?? 0,
        };
      });

      // One DHL booking for the order's blanks. DHL knows the addresses of the warehouse_to_printing leg itself;
      // the weight comes from the products. A product without a weight is reported instead of guessed,
      // because DHL refuses a booking without one, so then no booking is saved.
      const weightKg = bookingWeightKg(picked);
      const booking: BlanksShipmentBooking | null = weightKg === null ? null : {
        order_number: orderNumber,
        leg: 'warehouse_to_printing',
        product_type: bookingProductType(picked),
        size: bookingSize(picked),
        weight_kg: weightKg,
      };
      const dhlMessage = booking ? await tx.outboxMessage.create({ data: outboxEntry('dhl', 'create_booking', booking) }) : null;
      const sentToPrint: SentToPrintData = { order_number: orderNumber };
      const controlTowerMessage = await tx.outboxMessage.create({ data: outboxEntry('controltower', 'sent_to_print', sentToPrint) });

      return {
        outgoing: { dhl: dhlMessage, controlTower: controlTowerMessage },
        dhlProblem: booking ? null : 'the weight of a product in this order is not set',
      };
    });

    // DHL and the control tower are separate partners: one failing does not stop the other
    const deliveries = await outboxService.deliver(outgoing.dhl ? [outgoing.dhl, outgoing.controlTower] : [outgoing.controlTower]);
    const dhl = outgoing.dhl ? deliveries.find((delivery) => delivery.id === outgoing.dhl!.id) : undefined;
    const controlTower = deliveries.find((delivery) => delivery.id === outgoing.controlTower.id);
    const shipmentId = (dhl?.answer as { shipment_id?: unknown } | null)?.shipment_id;

    return {
      reservations: await this.getReservations(orderNumber),
      dhlBooked: dhl?.delivered === true,
      dhlShipmentId: typeof shipmentId === 'string' ? shipmentId : null,
      dhlError: dhl ? (dhl.delivered ? undefined : dhl.error ?? 'unknown error') : dhlProblem ?? undefined,
      dhlRetrying: dhl !== undefined && !dhl.delivered,
      controlTowerNotified: controlTower?.delivered === true,
      controlTowerError: controlTower?.delivered ? undefined : controlTower?.error ?? 'unknown error',
    };
  }
}

export const reservationService = new ReservationService();
