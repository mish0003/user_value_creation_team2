import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { calculateEta, formatAsnNumber } from '../lib/dispatch.js';
import { resolveDispatchQuantities, type DispatchQuantity } from '../lib/partialDispatch.js';
import { calculatePlannedDispatchDate, DEFAULT_LEAD_TIME_DAYS } from '../lib/purchaseOrders.js';
import { sendPoDispatched } from './partnerClients.js';
import { bookDhlTransport } from './dhlClient.js';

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
  // Only after Dispatch: whether DHL booked the transport to the warehouse, its shipment id, or why not
  dhlBooked?: boolean;
  dhlShipmentId?: string;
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
  // Then the dispatch notice goes to the control tower. If that fails, the dispatch stays and the page offers Resend.
  // US-HK-11: with quantities, a line may ship fewer units than ordered (demo "dispatch fewer units").
  async dispatch(poNumber: string, now = new Date(), quantities?: DispatchQuantity[]): Promise<DispatchResult> {
    await prisma.$transaction(async (tx) => {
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

      await tx.shipment.create({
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
    });

    // DHL picks the shipment up in Hong Kong (leg hk_to_warehouse). Like the control tower notice, a failed booking
    // keeps the dispatch; the answer then says so.
    const dhl = await this.bookDhl(poNumber);
    return { ...(await this.notifyControlTower(poNumber)), ...dhl };
  }

  // Books the DHL transport of the new shipment with the units it contains
  private async bookDhl(poNumber: string): Promise<Pick<DispatchResult, 'dhlBooked' | 'dhlShipmentId' | 'dhlError'>> {
    const shipment = (await this.getPurchaseOrder(poNumber))!.shipments[0];
    try {
      const shipmentId = await bookDhlTransport({
        poNumber,
        lines: shipment.lines.map((line) => ({ sku: line.purchaseOrderLine.sku, quantity: line.quantity })),
      });
      // null: DHL_URL is not set, so nothing was booked
      return shipmentId === null ? {} : { dhlBooked: true, dhlShipmentId: shipmentId };
    } catch (error) {
      return { dhlBooked: false, dhlError: error instanceof Error ? error.message : 'unknown error' };
    }
  }

  // The Resend button: sends the dispatch notice again, with the same message_id, after the control tower was down
  async resendDispatchNotice(poNumber: string): Promise<DispatchResult> {
    const purchaseOrder = await this.getPurchaseOrder(poNumber);
    if (!purchaseOrder) {
      throw new AppError(404, 'NOT_FOUND', `Purchase order ${poNumber} does not exist`);
    }
    if (purchaseOrder.shipments.length === 0) {
      throw new AppError(409, 'INVALID_STATUS', `Purchase order ${poNumber} has not been dispatched yet`);
    }
    return this.notifyControlTower(poNumber);
  }

  // Sends po_dispatched for the newest shipment and records when it was delivered
  private async notifyControlTower(poNumber: string): Promise<DispatchResult> {
    const purchaseOrder = (await this.getPurchaseOrder(poNumber))!;
    const shipment = purchaseOrder.shipments[0];

    try {
      await sendPoDispatched({
        messageId: shipment.poDispatchedMessageId,
        poNumber,
        dispatchedAt: shipment.dispatchedAt,
        eta: shipment.eta,
        lines: shipment.lines.map((line) => ({
          line_number: line.purchaseOrderLine.lineNumber,
          sku: line.purchaseOrderLine.sku,
          quantity: line.quantity,
          // US-HK-11: only a line shipped short carries ordered_quantity, so the control tower sees what is missing
          ...(line.quantity < line.purchaseOrderLine.quantity ? { ordered_quantity: line.purchaseOrderLine.quantity } : {}),
        })),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown error';
      return { purchaseOrder, controlTowerNotified: false, controlTowerError: reason };
    }

    await prisma.shipment.update({ where: { id: shipment.id }, data: { poDispatchedSentAt: new Date() } });
    return { purchaseOrder: (await this.getPurchaseOrder(poNumber))!, controlTowerNotified: true };
  }
}
