import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { isQuantityMismatch, quantityMismatchMessage, receiptSources } from '../lib/goodsReceipt.js';
import { nextPoNumber } from '../lib/poNumber.js';
import { outboxEntry, outboxService } from './OutboxService.js';
import type { GoodsReceivedData, PurchaseOrderData } from './partnerClients.js';

// One received line as the warehouse user entered it on the page
export interface ReceivedLineInput {
  lineNumber: number;
  sku: string;
  quantity: number; // 0 when nothing of this line arrived
}

// One line of the registered receipt
export interface ReceivedLine {
  lineNumber: number;
  sku: string;
  stockId: number;
  requestedQuantity: number;
  receivedQuantity: number;
  quantityMismatch: boolean;
}

// What the goods receipt did, so the route can answer and run the low-stock check
export interface GoodsReceiptResult {
  poNumber: string;
  receivedAt: Date;
  lines: ReceivedLine[];
  controlTowerNotified: boolean;
  controlTowerError?: string;
}

// What creating a purchase order by hand did (S3-12)
export interface PurchaseOrderCreated {
  order: NonNullable<Awaited<ReturnType<PurchaseOrderService['getPurchaseOrder']>>>;
  hongKongNotified: boolean; // false while the outbox still retries it; the purchase order then stays PENDING
  hongKongError?: string;
}

// The purchase order with its lines and their SKU, as the page needs it
const withLines = {
  lines: { orderBy: { lineNumber: 'asc' as const }, include: { stock: { select: { sku: true } } } },
};

export class PurchaseOrderService {
  // Purchase orders to Hong Kong, newest first; only the ones not received yet when openOnly is true
  async getPurchaseOrders(openOnly: boolean) {
    return prisma.replenishmentOrder.findMany({
      where: openOnly ? { status: { not: 'RECEIVED' } } : {},
      include: withLines,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  // One purchase order with its lines, or null when it does not exist
  async getPurchaseOrder(poNumber: string) {
    return prisma.replenishmentOrder.findUnique({ where: { poNumber }, include: withLines });
  }

  // A purchase order made by hand on the warehouse page (S3-12): one SKU and a quantity.
  // 1. In one transaction: the next PO number of the year, the purchase order (PENDING, MANUAL_OVERRIDE) with one
  //    line, the quantity added to the stock in Hong Kong (ordered, still at the supplier), and the
  //    create_purchase_order message for Hong Kong in the outbox.
  // 2. Then the message is sent. When Hong Kong accepts it, the purchase order becomes SENT_TO_SUPPLIER (the outbox
  //    does that, also on a retry). Only SKUs on the product list can be ordered.
  async createPurchaseOrder(sku: string, quantity: number, now = new Date()): Promise<PurchaseOrderCreated> {
    const { poNumber, outgoing } = await prisma.$transaction(async (tx) => {
      const product = await tx.inventory.findUnique({ where: { sku } });
      if (!product || !product.onProductList) {
        throw new AppError(404, 'NOT_FOUND', `SKU ${sku} is not on the product list`);
      }

      const year = now.getFullYear();
      const last = await tx.replenishmentOrder.findFirst({
        where: { poNumber: { startsWith: `PO-${year}-` } },
        orderBy: { poNumber: 'desc' },
      });
      const poNumber = nextPoNumber(year, last?.poNumber ?? null);

      await tx.replenishmentOrder.create({
        data: {
          poNumber,
          triggerType: 'MANUAL_OVERRIDE',
          status: 'PENDING',
          lines: { create: [{ lineNumber: 1, stockId: product.id, requestedQuantity: quantity }] },
        },
      });
      await tx.inventory.update({ where: { id: product.id }, data: { quantityHongKong: { increment: quantity } } });

      const data: PurchaseOrderData = { po_number: poNumber, lines: [{ line_number: 1, sku, quantity }] };
      const outgoing = await tx.outboxMessage.create({ data: outboxEntry('hongkong', 'create_purchase_order', data) });
      return { poNumber, outgoing };
    });

    const [delivery] = await outboxService.deliver([outgoing]);
    const order = await this.getPurchaseOrder(poNumber);
    if (!order) throw new AppError(500, 'INTERNAL_ERROR', `Purchase order ${poNumber} was not saved`);
    return {
      order,
      hongKongNotified: delivery.delivered,
      ...(delivery.delivered ? {} : { hongKongError: delivery.error ?? 'unknown error' }),
    };
  }

  // DHL delivered the purchase order's shipment at the warehouse (leg hk_to_warehouse): the goods are here and
  // waiting for the goods receipt. Sets the status to ARRIVED. Calling it twice changes nothing (DHL may retry).
  // A purchase order that was already received cannot arrive again (409 INVALID_STATUS).
  async markArrived(poNumber: string) {
    return prisma.$transaction(async (tx) => {
      const order = await tx.replenishmentOrder.findUnique({ where: { poNumber }, include: withLines });
      if (!order) {
        throw new AppError(404, 'NOT_FOUND', `Purchase order ${poNumber} does not exist`);
      }
      if (order.status === 'RECEIVED') {
        throw new AppError(409, 'INVALID_STATUS', `Purchase order ${poNumber} was already received`);
      }
      if (order.status === 'ARRIVED') return order;
      await tx.replenishmentOrder.update({ where: { id: order.id }, data: { status: 'ARRIVED' } });
      return { ...order, status: 'ARRIVED' };
    });
  }

  // Goods receipt from Hong Kong (WH-08, US-WH-09):
  // 1. In one transaction, per line: quantity_on_hand goes up by the received quantity, the same amount comes off
  //    in transit (then Hong Kong), a RECEIPT movement is written and received_quantity is filled.
  //    A quantity that differs from the order is still booked, with a QUANTITY_MISMATCH alert (warehouse ERD).
  //    The purchase order becomes RECEIVED, so it cannot be received twice.
  //    goods_received for the control tower is saved in the outbox in the same transaction (S3-13).
  // 2. Then it is sent. When the control tower cannot be reached, the receipt stays registered and the outbox
  //    keeps sending the message until it arrives.
  async receiveGoods(poNumber: string, lines: ReceivedLineInput[], operatorId: string | null): Promise<GoodsReceiptResult> {
    const receivedAt = new Date();

    const { receivedLines, outgoing } = await prisma.$transaction(async (tx) => {
      const order = await tx.replenishmentOrder.findUnique({ where: { poNumber }, include: withLines });
      if (!order) {
        throw new AppError(404, 'NOT_FOUND', `Purchase order ${poNumber} does not exist`);
      }
      if (order.status === 'RECEIVED') {
        throw new AppError(409, 'DUPLICATE', `Purchase order ${poNumber} was already received`);
      }

      // Every line of the purchase order needs a received quantity (0 when nothing arrived), for the right SKU
      for (const input of lines) {
        const line = order.lines.find((l) => l.lineNumber === input.lineNumber);
        if (!line) {
          throw new AppError(400, 'VALIDATION_ERROR', `${poNumber} has no line ${input.lineNumber}`);
        }
        if (line.stock.sku !== input.sku) {
          throw new AppError(400, 'VALIDATION_ERROR', `Line ${input.lineNumber} of ${poNumber} is ${line.stock.sku}, not ${input.sku}`);
        }
      }
      const missing = order.lines.filter((l) => !lines.some((input) => input.lineNumber === l.lineNumber));
      if (missing.length > 0) {
        const numbers = missing.map((l) => l.lineNumber).join(', ');
        throw new AppError(400, 'VALIDATION_ERROR', `Enter the received quantity of every line of ${poNumber} (missing: line ${numbers})`);
      }

      const result: ReceivedLine[] = [];
      for (const line of order.lines) {
        const receivedQuantity = lines.find((input) => input.lineNumber === line.lineNumber)!.quantity;

        if (receivedQuantity > 0) {
          const product = await tx.inventory.findUnique({ where: { id: line.stockId } });
          const { fromInTransit, fromHongKong } = receiptSources(
            receivedQuantity, product?.quantityInTransit ?? 0, product?.quantityHongKong ?? 0,
          );
          await tx.inventory.update({
            where: { id: line.stockId },
            data: {
              quantityOnHand: { increment: receivedQuantity },
              quantityInTransit: { decrement: fromInTransit },
              quantityHongKong: { decrement: fromHongKong },
            },
          });
          await tx.stockMovement.create({
            data: {
              stockId: line.stockId,
              replenishmentId: order.id,
              movementType: 'RECEIPT',
              quantityChange: receivedQuantity,
              operatorId,
            },
          });
        }

        await tx.replenishmentOrderLine.update({ where: { id: line.id }, data: { receivedQuantity } });

        const mismatch = isQuantityMismatch(line.requestedQuantity, receivedQuantity);
        if (mismatch) {
          await tx.warehouseAlert.create({
            data: {
              stockId: line.stockId,
              alertType: 'QUANTITY_MISMATCH',
              severity: 'WARNING',
              message: quantityMismatchMessage(poNumber, line.stock.sku, line.requestedQuantity, receivedQuantity),
            },
          });
        }

        result.push({
          lineNumber: line.lineNumber,
          sku: line.stock.sku,
          stockId: line.stockId,
          requestedQuantity: line.requestedQuantity,
          receivedQuantity,
          quantityMismatch: mismatch,
        });
      }

      await tx.replenishmentOrder.update({ where: { id: order.id }, data: { status: 'RECEIVED' } });

      // The control tower only gets the lines that arrived (its quantity must be 1 or more)
      const data: GoodsReceivedData = {
        po_number: poNumber,
        lines: result
          .filter((line) => line.receivedQuantity > 0)
          .map((line) => ({ line_number: line.lineNumber, sku: line.sku, quantity: line.receivedQuantity })),
        received_at: receivedAt.toISOString(),
      };
      const outgoing = await tx.outboxMessage.create({ data: outboxEntry('controltower', 'goods_received', data) });
      return { receivedLines: result, outgoing };
    });

    const [delivery] = await outboxService.deliver([outgoing]);
    const result: GoodsReceiptResult = { poNumber, receivedAt, lines: receivedLines, controlTowerNotified: delivery.delivered };
    if (!delivery.delivered) result.controlTowerError = delivery.error ?? 'unknown error';
    return result;
  }
}

export const purchaseOrderService = new PurchaseOrderService();
