import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { formatAsnNumber, isEtaAllowed } from '../lib/dispatch.js';
import { sendPoDispatched } from './controlTowerClient.js';

// What happened after "Dispatch" or "Resend dispatch notice", so the page can show it
export interface DispatchResult {
  poNumber: string;
  asnNumber: string;
  eta: string;
  controlTowerNotified: boolean;
  controlTowerError?: string;
}

type ShipmentWithLines = {
  id: number;
  asnNumber: string;
  eta: string;
  dispatchedAt: Date;
  poDispatchedMessageId: string;
  lines: { quantity: number; purchaseOrderLine: { lineNumber: number; sku: string } }[];
};

export class DispatchService {
  // "Dispatch" (use case specification Dispatch Shipment, steps 6–10)
  async dispatch(poNumber: string, eta: string, now: Date = new Date()): Promise<DispatchResult> {
    // Step 6, BR4: the ETA is not before today
    if (!isEtaAllowed(eta, now)) {
      throw new AppError(400, 'VALIDATION_ERROR', `eta ${eta} must be a date in the format YYYY-MM-DD and not before today`);
    }

    const purchaseOrder = await prisma.purchaseOrder.findUnique({
      where: { poNumber },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    if (!purchaseOrder) {
      throw new AppError(404, 'NOT_FOUND', `Purchase order ${poNumber} does not exist`);
    }

    // BR1: only a purchase order that is not dispatched yet can be dispatched
    if (purchaseOrder.status !== 'received') {
      throw new AppError(
        409,
        'INVALID_STATUS',
        `Purchase order ${poNumber} has status ${purchaseOrder.status}; only a received purchase order can be dispatched`,
      );
    }

    // Step 7: save the shipment, its lines and the new order status in one transaction (E2: all or nothing).
    // The whole open quantity is dispatched; partial dispatch (HK-06) comes later.
    const shipment = await prisma.$transaction(async (tx) => {
      const lastShipment = await tx.shipment.findFirst({ orderBy: { id: 'desc' }, select: { id: true } });

      const created = await tx.shipment.create({
        data: {
          asnNumber: formatAsnNumber((lastShipment?.id ?? 0) + 1),
          purchaseOrderId: purchaseOrder.id,
          eta,
          dispatchedAt: now,
          poDispatchedMessageId: randomUUID(),
          lines: {
            create: purchaseOrder.lines.map((line) => ({ purchaseOrderLineId: line.id, quantity: line.quantity })),
          },
        },
        include: { lines: { include: { purchaseOrderLine: true } } },
      });

      await tx.purchaseOrder.update({ where: { id: purchaseOrder.id }, data: { status: 'dispatched' } });
      return created;
    });

    // Steps 8–9: tell the control tower. The shipment stays saved even if this fails (E3, E4).
    return this.sendNotice(poNumber, shipment);
  }

  // E3: send po_dispatched again for the latest shipment whose notice did not arrive
  async resendNotice(poNumber: string): Promise<DispatchResult> {
    const shipment = await prisma.shipment.findFirst({
      where: { purchaseOrder: { poNumber } },
      orderBy: { dispatchedAt: 'desc' },
      include: { lines: { include: { purchaseOrderLine: true } } },
    });
    if (!shipment) {
      throw new AppError(404, 'NOT_FOUND', `Purchase order ${poNumber} has no shipment`);
    }
    if (shipment.poDispatchedSentAt) {
      throw new AppError(409, 'ALREADY_SENT', `The dispatch notice for ${shipment.asnNumber} has already been sent`);
    }

    return this.sendNotice(poNumber, shipment);
  }

  private async sendNotice(poNumber: string, shipment: ShipmentWithLines): Promise<DispatchResult> {
    const result = { poNumber, asnNumber: shipment.asnNumber, eta: shipment.eta };

    try {
      await sendPoDispatched({
        messageId: shipment.poDispatchedMessageId,
        poNumber,
        asnNumber: shipment.asnNumber,
        dispatchedAt: shipment.dispatchedAt,
        eta: shipment.eta,
        lines: shipment.lines.map((line) => ({
          lineNumber: line.purchaseOrderLine.lineNumber,
          sku: line.purchaseOrderLine.sku,
          quantity: line.quantity,
        })),
      });
    } catch (error) {
      // E3 / E4: keep the shipment; po_dispatched_sent_at stays empty, so the page offers a resend
      const reason = error instanceof Error ? error.message : 'unknown error';
      return { ...result, controlTowerNotified: false, controlTowerError: reason };
    }

    await prisma.shipment.update({ where: { id: shipment.id }, data: { poDispatchedSentAt: new Date() } });
    return { ...result, controlTowerNotified: true };
  }
}
