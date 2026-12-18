import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { IN_CUSTOMS, IN_TRANSIT } from '../lib/customs.js';
import { outboxService, type OutboxRow } from './OutboxService.js';
import type { PurchaseOrderService } from './PurchaseOrderService.js';

type PurchaseOrderWithShipments = NonNullable<Awaited<ReturnType<PurchaseOrderService['getPurchaseOrder']>>>;

// What the page gets back: the updated purchase order and whether the control tower was told
export interface CustomsResult {
  purchaseOrder: PurchaseOrderWithShipments;
  controlTowerNotified: boolean;
  controlTowerError?: string;
}

export interface CustomsHoldInput {
  customsLocation: string;
  expectedReleaseDate: string; // YYYY-MM-DD
}

// The demo customs hold (US-HK-09) and its release (US-HK-10) of a purchase order's newest shipment.
// Like a print breakdown: the change is saved first and then pushed to the control tower (customs_hold /
// customs_released), which shows an alert for the held shipment (US-CT-05). S3-17: the message is saved in the
// outbox together with the change. If the control tower is down, the change stays saved, the page shows a warning
// and the outbox sends the message again every 10 seconds.
export class CustomsService {
  constructor(private readonly purchaseOrders: PurchaseOrderService) {}

  async placeHold(poNumber: string, input: CustomsHoldInput, now = new Date()): Promise<CustomsResult> {
    const shipment = await this.newestShipment(poNumber);
    if (shipment.status === IN_CUSTOMS) {
      throw new AppError(409, 'INVALID_STATUS', `Shipment ${shipment.asnNumber} is already held in customs`);
    }

    const message = await prisma.$transaction(async (tx) => {
      // Only changes a shipment that is still in transit, so two clicks at the same moment hold it once
      const { count } = await tx.shipment.updateMany({
        where: { id: shipment.id, status: IN_TRANSIT },
        data: { status: IN_CUSTOMS, customsLocation: input.customsLocation, customsReleaseDate: input.expectedReleaseDate },
      });
      if (count === 0) {
        throw new AppError(409, 'INVALID_STATUS', `Shipment ${shipment.asnNumber} is already held in customs`);
      }
      return outboxService.save('controltower', 'customs_hold', {
        po_number: poNumber,
        asn_number: shipment.asnNumber,
        lines: shipmentLines(shipment),
        customs_location: input.customsLocation,
        expected_release_date: input.expectedReleaseDate,
        held_at: now.toISOString(),
      }, tx);
    });

    return this.notifyControlTower(poNumber, message);
  }

  async release(poNumber: string, now = new Date()): Promise<CustomsResult> {
    const shipment = await this.newestShipment(poNumber);
    if (shipment.status !== IN_CUSTOMS) {
      throw new AppError(409, 'INVALID_STATUS', `Shipment ${shipment.asnNumber} is not held in customs`);
    }

    // Back in transit; the location and release date only belong to an active hold (ERD legend)
    const message = await prisma.$transaction(async (tx) => {
      const { count } = await tx.shipment.updateMany({
        where: { id: shipment.id, status: IN_CUSTOMS },
        data: { status: IN_TRANSIT, customsLocation: null, customsReleaseDate: null },
      });
      if (count === 0) {
        throw new AppError(409, 'INVALID_STATUS', `Shipment ${shipment.asnNumber} is not held in customs`);
      }
      return outboxService.save('controltower', 'customs_released', {
        po_number: poNumber,
        asn_number: shipment.asnNumber,
        lines: shipmentLines(shipment),
        released_at: now.toISOString(),
      }, tx);
    });

    return this.notifyControlTower(poNumber, message);
  }

  // The prototype ships a purchase order in one shipment (also after a partial dispatch, US-HK-11), so the newest shipment is the one
  private async newestShipment(poNumber: string) {
    const purchaseOrder = await this.purchaseOrders.getPurchaseOrder(poNumber);
    if (!purchaseOrder) {
      throw new AppError(404, 'NOT_FOUND', `Purchase order ${poNumber} does not exist`);
    }
    const shipment = purchaseOrder.shipments[0];
    if (!shipment) {
      throw new AppError(409, 'INVALID_STATUS', `Purchase order ${poNumber} has not been dispatched yet, so there is no shipment in customs`);
    }
    return shipment;
  }

  // Sends the message that was just saved; when it fails, the outbox sends it again later
  private async notifyControlTower(poNumber: string, message: OutboxRow): Promise<CustomsResult> {
    const [delivery] = await outboxService.deliverNow([message]);
    const purchaseOrder = (await this.purchaseOrders.getPurchaseOrder(poNumber))!;
    return delivery.delivered
      ? { purchaseOrder, controlTowerNotified: true }
      : { purchaseOrder, controlTowerNotified: false, controlTowerError: delivery.error ?? 'unknown error' };
  }
}

// The lines of a shipment in the contract format: line_number and sku of the purchase order line, quantity shipped
function shipmentLines(shipment: PurchaseOrderWithShipments['shipments'][number]) {
  return shipment.lines.map((line) => ({
    line_number: line.purchaseOrderLine.lineNumber,
    sku: line.purchaseOrderLine.sku,
    quantity: line.quantity,
  }));
}
