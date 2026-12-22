import { Router } from 'express';
import { z } from 'zod';
import { purchaseOrderService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { AppError } from '../lib/errors.js';
import { findRepeatedLines, isValidPoNumber } from '../lib/purchaseOrders.js';
import type { PurchaseOrderDetail, PurchaseOrderSummary, ShipmentSummary } from '../types/index.js';

export const purchaseOrdersRouter = Router();

const poNumberSchema = z.string().refine(isValidPoNumber, 'po_number must look like PO-2026-000045');

const poNumberParamsSchema = z.object({ po_number: poNumberSchema });

// create_purchase_order from the warehouse (contracts.md 5.4, use case "Receive purchase order").
// Paths start with "meta" or "data", so errors name the field, e.g. "data.lines.0.quantity".
const createPurchaseOrderSchema = z.object({
  meta: z.object({
    message_id: z.string().uuid(),
    message_type: z.literal('create_purchase_order'),
    source: z.string().min(1),
    // ISO 8601 timestamp, e.g. 2026-12-03T02:00:00Z; an offset is accepted, like in the control tower
    sent_at: z.string().datetime({ offset: true }),
    version: z.literal(1),
  }),
  data: z.object({
    po_number: poNumberSchema,
    lines: z
      .array(z.object({
        line_number: z.number().int().positive(),
        sku: z.string().min(1),
        quantity: z.number().int().positive(),
      }))
      .min(1, 'A purchase order needs at least one line')
      // BR1: names the line that repeats a line_number
      .superRefine((lines, ctx) => {
        for (const index of findRepeatedLines(lines)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: [index, 'line_number'], message: 'line_number must be unique within the purchase order' });
        }
      }),
  }),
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

// A shipment row as the service loads it: its lines point to the purchase order line for line_number and sku
type ShipmentRow = {
  asnNumber: string;
  status: string;
  dispatchedAt: Date;
  eta: string;
  poDispatchedSentAt: Date | null;
  customsLocation: string | null;
  customsReleaseDate: string | null;
  lines: { quantity: number; purchaseOrderLine: { lineNumber: number; sku: string } }[];
};

export function toShipmentSummary(row: ShipmentRow): ShipmentSummary {
  return {
    asn_number: row.asnNumber,
    status: row.status,
    dispatched_at: row.dispatchedAt.toISOString(),
    eta: row.eta,
    dispatch_notice_sent: Boolean(row.poDispatchedSentAt),
    customs_location: row.customsLocation,
    // Same name as in the customs_hold message to the control tower (review of #253)
    expected_release_date: row.customsReleaseDate,
    // The quantity in this shipment, with the line_number and sku of the purchase order line
    lines: row.lines.map((line) => ({
      line_number: line.purchaseOrderLine.lineNumber,
      sku: line.purchaseOrderLine.sku,
      quantity: line.quantity,
    })),
  };
}

// The detail view (US-HK-04): everything from the list plus every shipment of the purchase order
export function toPurchaseOrderDetail(
  row: Omit<Parameters<typeof toPurchaseOrderSummary>[0], 'shipments'> & { shipments: ShipmentRow[] },
): PurchaseOrderDetail {
  return { ...toPurchaseOrderSummary(row), shipments: row.shipments.map(toShipmentSummary) };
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

// POST /api/purchase-orders – a new purchase order, sent by the warehouse (HK-01, US-HK-02, contracts.md 5.4).
// The answer is the acknowledgement: status received and the planned dispatch date (HK-02).
purchaseOrdersRouter.post('/', asyncHandler(async (req, res) => {
  // parse() throws a ZodError for a missing or wrong field; the error handler turns it into a 400
  const { meta, data } = createPurchaseOrderSchema.parse(req.body);

  const purchaseOrder = await purchaseOrderService.receivePurchaseOrder({
    messageId: meta.message_id,
    source: meta.source,
    poNumber: data.po_number,
    lines: data.lines.map((line) => ({ lineNumber: line.line_number, sku: line.sku, quantity: line.quantity })),
  });

  res.status(201).json({
    meta: createMeta('purchase_order_received'),
    data: {
      po_number: purchaseOrder.poNumber,
      status: purchaseOrder.status,
      planned_dispatch_date: purchaseOrder.plannedDispatchDate,
    },
  });
}));

// GET /api/purchase-orders/{po_number} – purchase order status (HK-08, contracts.md section 5.4).
// Also the detail view of our own page (US-HK-04), so it adds the shipments.
purchaseOrdersRouter.get('/:po_number', asyncHandler(async (req, res) => {
  const { po_number: poNumber } = poNumberParamsSchema.parse(req.params);

  const purchaseOrder = await purchaseOrderService.getPurchaseOrder(poNumber);
  if (!purchaseOrder) {
    throw new AppError(404, 'NOT_FOUND', `Purchase order ${poNumber} does not exist`);
  }

  res.json({
    meta: createMeta('purchase_order_status'),
    data: toPurchaseOrderDetail(purchaseOrder),
  });
}));

// What Dispatch and Resend answer: the updated purchase order and whether the control tower got the notice
function dispatchAnswer(messageType: string, result: Awaited<ReturnType<typeof purchaseOrderService.dispatch>>) {
  return {
    meta: createMeta(messageType),
    data: {
      purchase_order: toPurchaseOrderSummary(result.purchaseOrder),
      control_tower_notified: result.controlTowerNotified,
      // After Dispatch: whether DHL booked the transport to the warehouse (null for Resend, which does not book)
      dhl_booked: result.dhlBooked ?? null,
      // Only filled when the control tower or DHL could not be reached; the purchase order stays dispatched and
      // the outbox sends the message again every 10 seconds (S3-17)
      warning: [
        result.controlTowerNotified ? null : `Dispatched, but the control tower was not told yet: ${result.controlTowerError}. It is sent again automatically; press Resend to try right now.`,
        result.dhlBooked === false ? `DHL could not book the transport to the warehouse yet: ${result.dhlError}. The booking is sent again automatically.` : null,
      ].filter((message) => message !== null).join(' ') || null,
    },
  };
}

// US-HK-11: optional quantities per line for the demo "dispatch fewer units than ordered".
// The service checks that each line exists and ships 1 to the ordered quantity.
const dispatchBodySchema = z.object({
  lines: z.array(z.object({
    line_number: z.number().int().min(1),
    quantity: z.number({ invalid_type_error: 'quantity must be a whole number' }).int('quantity must be a whole number').min(1, 'quantity must be at least 1'),
  })).min(1).optional(),
});

// POST /api/purchase-orders/{po_number}/dispatch – the Dispatch button (HK-03, T20).
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
purchaseOrdersRouter.post('/:po_number/dispatch', asyncHandler(async (req, res) => {
  const { po_number: poNumber } = poNumberParamsSchema.parse(req.params);
  // US-HK-11: an optional body ships fewer units, e.g. { "lines": [{ "line_number": 2, "quantity": 60 }] }
  const body = dispatchBodySchema.parse(req.body ?? {});
  const result = body.lines
    ? await purchaseOrderService.dispatch(poNumber, new Date(), body.lines.map((line) => ({ lineNumber: line.line_number, quantity: line.quantity })))
    : await purchaseOrderService.dispatch(poNumber);
  res.json(dispatchAnswer('po_dispatch_result', result));
}));

// POST /api/purchase-orders/{po_number}/dispatch-notice – the Resend button: sends the waiting messages now instead of in 10 seconds
purchaseOrdersRouter.post('/:po_number/dispatch-notice', asyncHandler(async (req, res) => {
  const { po_number: poNumber } = poNumberParamsSchema.parse(req.params);
  const result = await purchaseOrderService.resendDispatchNotice(poNumber);
  res.json(dispatchAnswer('po_dispatch_result', result));
}));
