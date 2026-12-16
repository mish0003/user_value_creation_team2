import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { IN_CUSTOMS, IN_TRANSIT } from '../lib/customs.js';
import { sendCustomsEvent } from './partnerClients.js';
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
// customs_released), which shows an alert for the held shipment (US-CT-05). If the control tower is down,
// the change stays saved and the page shows a warning.
export class CustomsService {
  constructor(private readonly purchaseOrders: PurchaseOrderService) {}

  async placeHold(poNumber: string, input: CustomsHoldInput, now = new Date()): Promise<CustomsResult> {
    const shipment = await this.newestShipment(poNumber);
    if (shipment.status === IN_CUSTOMS) {
      throw new AppError(409, 'INVALID_STATUS', `Shipment ${shipment.asnNumber} is already held in customs`);
    }

    // Only changes a shipment that is still in transit, so two clicks at the same moment hold it once
    const { count } = await prisma.shipment.updateMany({
      where: { id: shipment.id, status: IN_TRANSIT },
      data: { status: IN_CUSTOMS, customsLocation: input.customsLocation, customsReleaseDate: input.expectedReleaseDate },
    });
    if (count === 0) {
      throw new AppError(409, 'INVALID_STATUS', `Shipment ${shipment.asnNumber} is already held in customs`);
    }

    return this.notifyControlTower(poNumber, 'customs_hold', {
      po_number: poNumber,
      asn_number: shipment.asnNumber,
      lines: shipmentLines(shipment),
      customs_location: input.customsLocation,
      expected_release_date: input.expectedReleaseDate,
      held_at: now.toISOString(),
    });
  }

  async release(poNumber: string, now = new Date()): Promise<CustomsResult> {
    const shipment = await this.newestShipment(poNumber);
    if (shipment.status !== IN_CUSTOMS) {
      throw new AppError(409, 'INVALID_STATUS', `Shipment ${shipment.asnNumber} is not held in customs`);
    }

    // Back in transit; the location and release date only belong to an active hold (ERD legend)
    const { count } = await prisma.shipment.updateMany({
      where: { id: shipment.id, status: IN_CUSTOMS },
      data: { status: IN_TRANSIT, customsLocation: null, customsReleaseDate: null },
    });
    if (count === 0) {
      throw new AppError(409, 'INVALID_STATUS', `Shipment ${shipment.asnNumber} is not held in customs`);
    }

    return this.notifyControlTower(poNumber, 'customs_released', {
      po_number: poNumber,
      asn_number: shipment.asnNumber,
      lines: shipmentLines(shipment),
      released_at: now.toISOString(),
    });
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

  private async notifyControlTower(poNumber: string, messageType: 'customs_hold' | 'customs_released', data: Record<string, unknown>): Promise<CustomsResult> {
    let controlTowerError: string | undefined;
    try {
      await sendCustomsEvent(messageType, data);
    } catch (error) {
      controlTowerError = error instanceof Error ? error.message : 'unknown error';
    }
    const purchaseOrder = (await this.purchaseOrders.getPurchaseOrder(poNumber))!;
    return controlTowerError === undefined
      ? { purchaseOrder, controlTowerNotified: true }
      : { purchaseOrder, controlTowerNotified: false, controlTowerError };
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
