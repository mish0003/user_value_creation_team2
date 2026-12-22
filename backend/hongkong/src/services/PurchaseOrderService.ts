import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { calculateEta, formatAsnNumber } from '../lib/dispatch.js';
import { resolveDispatchQuantities, type DispatchQuantity } from '../lib/partialDispatch.js';
import { calculatePlannedDispatchDate, DEFAULT_LEAD_TIME_DAYS } from '../lib/purchaseOrders.js';
import { getDhlBookingsUrl } from '../lib/dhl.js';
import { poDispatchedData } from './partnerClients.js';
import { bookingData } from './dhlClient.js';
import { outboxService, type DeliveryResult } from './OutboxService.js';

// Lines in line order and shipments newest first, so the latest ETA is shipments[0]
const purchaseOrderInclude = {
  lines: { orderBy: { lineNumber: 'asc' as const } },
  shipments: {
    orderBy: { dispatchedAt: 'desc' as const },
    include: { lines: { include: { purchaseOrderLine: true }, orderBy: { purchaseOrderLine: { lineNumber: 'asc' as const } } } },
  },
};

type PurchaseOrderWithShipments = NonNullable<Awaited<ReturnType<PurchaseOrderService['getPurchaseOrder']>>>;

// The result of Dispatch or Resend, so the page can show what happened
export interface DispatchResult {
  purchaseOrder: PurchaseOrderWithShipments;
  controlTowerNotified: boolean;
  controlTowerError?: string;
  // Only after Dispatch: whether DHL booked the transport to the warehouse, or why not yet
  dhlBooked?: boolean;
  dhlError?: string;
}

// A new purchase order from the warehouse (create_purchase_order, contracts.md 5.4), already checked by the route
export interface NewPurchaseOrder {
  messageId: string;
  source: string;
  poNumber: string;
  lines: { lineNumber: number; sku: string; quantity: number }[];
}

// Prisma's error code for a unique constraint violation (here: the same message_id or po_number twice)
function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';
}

export class PurchaseOrderService {
  // POST /api/purchase-orders: a purchase order from the warehouse (US-HK-02, use case "Receive purchase order").
  // A message_id or po_number that was already processed gets 409 DUPLICATE, e.g. when the warehouse
  // tries again after a timeout (BR4). Planned dispatch date = date received + lead time from settings (BR2).
  // The order, its lines and the message_id are saved in one transaction, so an error saves nothing.
  async receivePurchaseOrder(input: NewPurchaseOrder, now = new Date()) {
    const details = [{ po_number: input.poNumber }];
    const alreadyReceived = new AppError(409, 'DUPLICATE', `Purchase order ${input.poNumber} was already received`, details);

    try {
      return await prisma.$transaction(async (tx) => {
        if (await tx.processedMessage.findUnique({ where: { messageId: input.messageId } })) {
          throw new AppError(409, 'DUPLICATE', `Message ${input.messageId} was already processed`, details);
        }
        if (await tx.purchaseOrder.findUnique({ where: { poNumber: input.poNumber } })) {
          throw alreadyReceived;
        }

        const setting = await tx.setting.findUnique({ where: { id: 1 } });
        const leadTimeDays = setting?.leadTimeDays ?? DEFAULT_LEAD_TIME_DAYS;

        await tx.processedMessage.create({
          data: { messageId: input.messageId, messageType: 'create_purchase_order', source: input.source },
        });
        return tx.purchaseOrder.create({
          data: {
            poNumber: input.poNumber,
            status: 'received',
            receivedAt: now,
            plannedDispatchDate: calculatePlannedDispatchDate(now, leadTimeDays),
            lines: { create: input.lines },
          },
        });
      });
    } catch (error) {
      // Two copies at the same moment: the database's unique key stops the second one
      if (isUniqueViolation(error)) throw alreadyReceived;
      throw error;
    }
  }

  // All purchase orders for the supplier's list (HK-03), newest first
  async getPurchaseOrders() {
    return prisma.purchaseOrder.findMany({
      include: purchaseOrderInclude,
      orderBy: { receivedAt: 'desc' },
    });
  }

  // One purchase order by its po_number (HK-08), or null if it does not exist
  async getPurchaseOrder(poNumber: string) {
    return prisma.purchaseOrder.findUnique({
      where: { poNumber },
      include: purchaseOrderInclude,
    });
  }

  // The Dispatch button (HK-03, T20). In one transaction: one shipment with every line in full,
  // ETA = today + the lead time from the settings page (US-HK-07), and the purchase order becomes dispatched.
  // US-HK-11: with quantities, a line may ship fewer units than ordered (demo "dispatch fewer units").
  // S3-17: the DHL booking and the dispatch notice are saved in the outbox in the same transaction, so they can
  // never get lost, and then sent right away. If DHL or the control tower is down, the outbox sends them again
  // every 10 seconds; the dispatch itself stays.
  async dispatch(poNumber: string, now = new Date(), quantities?: DispatchQuantity[]): Promise<DispatchResult> {
    const messages = await prisma.$transaction(async (tx) => {
      const purchaseOrder = await tx.purchaseOrder.findUnique({ where: { poNumber }, include: { lines: true } });
      if (!purchaseOrder) {
        throw new AppError(404, 'NOT_FOUND', `Purchase order ${poNumber} does not exist`);
      }
      if (purchaseOrder.status === 'dispatched') {
        throw new AppError(409, 'DUPLICATE', `Purchase order ${poNumber} was already dispatched`);
      }
      const shipped = resolveDispatchQuantities(purchaseOrder.lines, quantities);
      // US-HK-07: ETA = dispatch date + the lead time from the settings page (default 21 days), like the planned dispatch date
      const setting = await tx.setting.findUnique({ where: { id: 1 } });
      const leadTimeDays = setting?.leadTimeDays ?? DEFAULT_LEAD_TIME_DAYS;

      const shipment = await tx.shipment.create({
        data: {
          asnNumber: formatAsnNumber(poNumber),
          purchaseOrderId: purchaseOrder.id,
          eta: calculateEta(now, leadTimeDays),
          dispatchedAt: now,
          poDispatchedMessageId: randomUUID(),
          // Every line in full, unless the supplier entered fewer units (US-HK-11)
          lines: { create: purchaseOrder.lines.map((line) => ({ purchaseOrderLineId: line.id, quantity: shipped.get(line.id)! })) },
        },
      });
      await tx.purchaseOrder.update({ where: { id: purchaseOrder.id }, data: { status: 'dispatched' } });

      const lines = [...purchaseOrder.lines].sort((a, b) => a.lineNumber - b.lineNumber);
      const saved = [];
      // DHL picks the shipment up in Hong Kong (leg hk_to_warehouse). Without DHL_URL nothing is booked.
      if (getDhlBookingsUrl()) {
        saved.push(await outboxService.save('dhl', 'create_booking', bookingData({
          poNumber,
          lines: lines.map((line) => ({ sku: line.sku, quantity: shipped.get(line.id)! })),
        }), tx));
      }
      // The dispatch notice keeps the message_id the shipment stores, so a resend is recognised as the same message
      saved.push(await outboxService.save('controltower', 'po_dispatched', poDispatchedData({
        poNumber,
        dispatchedAt: shipment.dispatchedAt,
        eta: shipment.eta,
        lines: lines.map((line) => ({
          line_number: line.lineNumber,
          sku: line.sku,
          quantity: shipped.get(line.id)!,
          // US-HK-11: only a line shipped short carries ordered_quantity, so the control tower sees what is missing
          ...(shipped.get(line.id)! < line.quantity ? { ordered_quantity: line.quantity } : {}),
        })),
      }), tx, shipment.poDispatchedMessageId));
      return saved;
    });

    const deliveries = await outboxService.deliverNow(messages);
    const purchaseOrder = (await this.getPurchaseOrder(poNumber))!;
    return { purchaseOrder, ...controlTowerOutcome(deliveries), ...dhlOutcome(deliveries) };
  }

  // The Resend button. The outbox already sends a waiting dispatch notice every 10 seconds; Resend does not wait
  // for that and sends the waiting messages right now. The notice keeps its message_id, so it is never shown twice.
  async resendDispatchNotice(poNumber: string): Promise<DispatchResult> {
    const before = await this.getPurchaseOrder(poNumber);
    if (!before) {
      throw new AppError(404, 'NOT_FOUND', `Purchase order ${poNumber} does not exist`);
    }
    if (before.shipments.length === 0) {
      throw new AppError(409, 'INVALID_STATUS', `Purchase order ${poNumber} has not been dispatched yet`);
    }

    const deliveries = await outboxService.deliverPending();
    const purchaseOrder = (await this.getPurchaseOrder(poNumber))!;
    if (purchaseOrder.shipments[0].poDispatchedSentAt) {
      return { purchaseOrder, controlTowerNotified: true };
    }
    // Not delivered: the reason of the failed attempt, or the retry timer is sending it at this very moment
    const failed = deliveries.find((delivery) => delivery.message_type === 'po_dispatched' && !delivery.delivered);
    return { purchaseOrder, controlTowerNotified: false, controlTowerError: failed?.error ?? 'it is being sent right now' };
  }
}

// Whether the control tower got the dispatch notice that was just sent, or why not yet
function controlTowerOutcome(deliveries: DeliveryResult[]): Pick<DispatchResult, 'controlTowerNotified' | 'controlTowerError'> {
  const notice = deliveries.find((delivery) => delivery.target === 'controltower');
  return notice?.delivered ? { controlTowerNotified: true } : { controlTowerNotified: false, controlTowerError: notice?.error ?? 'unknown error' };
}

// Whether DHL booked the transport, or why not yet; nothing when no booking was made (DHL_URL not set)
function dhlOutcome(deliveries: DeliveryResult[]): Pick<DispatchResult, 'dhlBooked' | 'dhlError'> {
  const booking = deliveries.find((delivery) => delivery.target === 'dhl');
  if (!booking) return {};
  return booking.delivered ? { dhlBooked: true } : { dhlBooked: false, dhlError: booking.error ?? 'unknown error' };
}
