import { Router } from 'express';
import { z } from 'zod';
import { purchaseOrderService, dispatchService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { AppError } from '../lib/errors.js';
import { isValidPoNumber } from '../lib/purchaseOrders.js';
import type { PurchaseOrderSummary } from '../types/index.js';
import type { DispatchResult } from '../services/DispatchService.js';

export const purchaseOrdersRouter = Router();

const poNumberParamsSchema = z.object({
  po_number: z.string().refine(isValidPoNumber, 'po_number must look like PO-2026-000045'),
});

// Body of the "Dispatch" button: the ETA at the warehouse (the rule "not before today" is checked in DispatchService)
const dispatchBodySchema = z.object({
  eta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'eta must be a date in the format YYYY-MM-DD'),
});

// Turns a database row into the JSON fields from contracts.md (snake_case, ISO dates)
export function toPurchaseOrderSummary(row: {
  poNumber: string;
  status: string;
  plannedDispatchDate: string;
  receivedAt: Date;
  updatedAt: Date;
  lines: { lineNumber: number; sku: string; quantity: number }[];
  shipments: { eta: string; asnNumber: string; poDispatchedSentAt: Date | null }[];
}): PurchaseOrderSummary {
  const latestShipment = row.shipments[0];
  return {
    po_number: row.poNumber,
    status: row.status,
    planned_dispatch_date: row.plannedDispatchDate,
    // ETA of the latest shipment; null while nothing is dispatched
    eta: latestShipment?.eta ?? null,
    asn_number: latestShipment?.asnNumber ?? null,
    dispatch_notice_sent: latestShipment ? latestShipment.poDispatchedSentAt !== null : null,
    lines: row.lines.map((line) => ({
      line_number: line.lineNumber,
      sku: line.sku,
      quantity: line.quantity,
    })),
    received_at: row.receivedAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

// GET /api/purchase-orders – the supplier's purchase order list (HK-03).
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
purchaseOrdersRouter.get('/', asyncHandler(async (_req, res) => {
  const purchaseOrders = await purchaseOrderService.getPurchaseOrders();

  res.json({
    meta: createMeta('purchase_order_list'),
    data: { purchase_orders: purchaseOrders.map(toPurchaseOrderSummary) },
  });
}));

// GET /api/purchase-orders/{po_number} – purchase order status (HK-08, contracts.md section 5.4)
purchaseOrdersRouter.get('/:po_number', asyncHandler(async (req, res) => {
  const { po_number: poNumber } = poNumberParamsSchema.parse(req.params);

  const purchaseOrder = await purchaseOrderService.getPurchaseOrder(poNumber);
  if (!purchaseOrder) {
    throw new AppError(404, 'NOT_FOUND', `Purchase order ${poNumber} does not exist`);
  }

  res.json({
    meta: createMeta('purchase_order_status'),
    data: toPurchaseOrderSummary(purchaseOrder),
  });
}));

// The answer to "Dispatch" and "Resend dispatch notice", so the page can show what happened
function toDispatchData(result: DispatchResult) {
  return {
    po_number: result.poNumber,
    asn_number: result.asnNumber,
    eta: result.eta,
    control_tower_notified: result.controlTowerNotified,
    // Only filled when the control tower did not receive po_dispatched (E3, E4)
    warning: result.controlTowerNotified
      ? null
      : `Shipment ${result.asnNumber} is saved, but the control tower was not told: ${result.controlTowerError}`,
  };
}

// POST /api/purchase-orders/{po_number}/dispatch – the "Dispatch" button (T20, HK-03).
// Saves a shipment with an ASN number and sends po_dispatched to the control tower.
purchaseOrdersRouter.post('/:po_number/dispatch', asyncHandler(async (req, res) => {
  const { po_number: poNumber } = poNumberParamsSchema.parse(req.params);
  const { eta } = dispatchBodySchema.parse(req.body ?? {});

  const result = await dispatchService.dispatch(poNumber, eta);

  res.status(201).json({ meta: createMeta('purchase_order_dispatched'), data: toDispatchData(result) });
}));

// POST /api/purchase-orders/{po_number}/dispatch-notice – the "Resend dispatch notice" button (E3).
// Sends po_dispatched again with its original message_id.
purchaseOrdersRouter.post('/:po_number/dispatch-notice', asyncHandler(async (req, res) => {
  const { po_number: poNumber } = poNumberParamsSchema.parse(req.params);

  const result = await dispatchService.resendNotice(poNumber);

  res.json({ meta: createMeta('dispatch_notice_resent'), data: toDispatchData(result) });
}));
