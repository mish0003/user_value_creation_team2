import { Router } from 'express';
import { z } from 'zod';
import { purchaseOrderService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { AppError } from '../lib/errors.js';
import { isValidPoNumber } from '../lib/purchaseOrders.js';
import type { PurchaseOrderSummary } from '../types/index.js';

export const purchaseOrdersRouter = Router();

const poNumberParamsSchema = z.object({
  po_number: z.string().refine(isValidPoNumber, 'po_number must look like PO-2026-000045'),
});

// Turns a database row into the JSON fields from contracts.md (snake_case, ISO dates)
export function toPurchaseOrderSummary(row: {
  poNumber: string;
  status: string;
  plannedDispatchDate: string;
  receivedAt: Date;
  updatedAt: Date;
  lines: { lineNumber: number; sku: string; quantity: number }[];
  shipments: { eta: string; poDispatchedSentAt?: Date | null }[];
}): PurchaseOrderSummary {
  return {
    po_number: row.poNumber,
    status: row.status,
    planned_dispatch_date: row.plannedDispatchDate,
    // ETA of the latest shipment; null while nothing is dispatched
    eta: row.shipments[0]?.eta ?? null,
    dispatch_notice_sent: row.shipments.length === 0 ? null : Boolean(row.shipments[0].poDispatchedSentAt),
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

// What Dispatch and Resend answer: the updated purchase order and whether the control tower got the notice
function dispatchAnswer(messageType: string, result: Awaited<ReturnType<typeof purchaseOrderService.dispatch>>) {
  return {
    meta: createMeta(messageType),
    data: {
      purchase_order: toPurchaseOrderSummary(result.purchaseOrder),
      control_tower_notified: result.controlTowerNotified,
      // Only filled when the control tower could not be reached; the purchase order stays dispatched
      warning: result.controlTowerNotified
        ? null
        : `Dispatched, but the control tower was not told: ${result.controlTowerError}. Press Resend to try again.`,
    },
  };
}

// POST /api/purchase-orders/{po_number}/dispatch – the Dispatch button (HK-03, T20).
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
purchaseOrdersRouter.post('/:po_number/dispatch', asyncHandler(async (req, res) => {
  const { po_number: poNumber } = poNumberParamsSchema.parse(req.params);
  const result = await purchaseOrderService.dispatch(poNumber);
  res.json(dispatchAnswer('po_dispatch_result', result));
}));

// POST /api/purchase-orders/{po_number}/dispatch-notice – the Resend button: sends po_dispatched again
purchaseOrdersRouter.post('/:po_number/dispatch-notice', asyncHandler(async (req, res) => {
  const { po_number: poNumber } = poNumberParamsSchema.parse(req.params);
  const result = await purchaseOrderService.resendDispatchNotice(poNumber);
  res.json(dispatchAnswer('po_dispatch_result', result));
}));
