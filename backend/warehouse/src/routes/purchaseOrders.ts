import { Router } from 'express';
import { z } from 'zod';
import { purchaseOrderService, stockAlertService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { isValidPoNumber } from '../lib/poNumber.js';
import { isValidSku, SKU_FORMAT_MESSAGE } from '../lib/sku.js';
import type { PurchaseOrderSummary } from '../types/index.js';

export const purchaseOrdersRouter = Router();

// ?open=true shows only the purchase orders that are not received yet (for the goods receipt form)
const purchaseOrdersQuerySchema = z.object({
  open: z.enum(['true', 'false']).optional(),
});

const poNumberParamsSchema = z.object({
  po_number: z.string().refine(isValidPoNumber, 'po_number must look like PO-2026-000045'),
});

// Body of POST /api/purchase-orders/{po_number}/receipt in the meta/data format; only "data" is used.
// One line per line of the purchase order, with the quantity that arrived (0 when nothing of it arrived).
// operator_id is optional: the warehouse has no login, so it is the name typed on the page (warehouse ERD).
const goodsReceiptSchema = z.object({
  data: z.object({
    lines: z.array(z.object({
      line_number: z.number().int().positive(),
      sku: z.string().refine(isValidSku, SKU_FORMAT_MESSAGE), // WH-01: e.g. SKU02LW
      quantity: z.number().int().min(0),
    })).min(1, 'a goods receipt needs at least one line'),
    operator_id: z.string().trim().min(1).max(100).optional(),
  }),
}).superRefine((body, ctx) => {
  // Every line_number may appear only once
  const seen = new Set<number>();
  body.data.lines.forEach((line, index) => {
    if (seen.has(line.line_number)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['data', 'lines', index, 'line_number'],
        message: `line_number ${line.line_number} appears more than once`,
      });
    }
    seen.add(line.line_number);
  });
  // Something has to arrive: a receipt of only zeros is not a goods receipt
  if (body.data.lines.every((line) => line.quantity === 0)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['data', 'lines'],
      message: 'at least one line needs a received quantity of 1 or more',
    });
  }
});

// Turns a database row into JSON fields (snake_case, ISO dates)
export function toPurchaseOrderSummary(row: {
  poNumber: string;
  status: string;
  triggerType: string;
  expectedDelivery: string | null;
  createdAt: Date;
  lines: { lineNumber: number; requestedQuantity: number; receivedQuantity: number | null; stock: { sku: string } }[];
}): PurchaseOrderSummary {
  return {
    po_number: row.poNumber,
    status: row.status,
    trigger_type: row.triggerType,
    expected_delivery: row.expectedDelivery,
    created_at: row.createdAt.toISOString(),
    lines: row.lines.map((line) => ({
      line_number: line.lineNumber,
      sku: line.stock.sku,
      requested_quantity: line.requestedQuantity,
      received_quantity: line.receivedQuantity,
    })),
  };
}

// GET /api/purchase-orders?open=true – purchase orders to Hong Kong, newest first (US-WH-09).
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
purchaseOrdersRouter.get('/', asyncHandler(async (req, res) => {
  const query = purchaseOrdersQuerySchema.parse(req.query);

  const orders = await purchaseOrderService.getPurchaseOrders(query.open === 'true');

  res.json({
    meta: createMeta('purchase_order_list'),
    data: { purchase_orders: orders.map(toPurchaseOrderSummary) },
  });
}));

// Body of POST /api/purchase-orders in the meta/data format; only "data" is used (S3-12).
// One SKU and how many to order from Hong Kong.
const newPurchaseOrderSchema = z.object({
  data: z.object({
    sku: z.string().refine(isValidSku, SKU_FORMAT_MESSAGE), // WH-01: e.g. SKU02LW
    quantity: z.number().int().positive().max(100_000),
  }),
});

// POST /api/purchase-orders – a purchase order made by hand on the warehouse page (S3-12).
// Saves it as PENDING with the next PO number and sends create_purchase_order to Hong Kong through the outbox.
// When Hong Kong accepted it, the answer shows SENT_TO_SUPPLIER; otherwise it stays PENDING with a warning,
// and the outbox keeps sending it until Hong Kong has it.
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
purchaseOrdersRouter.post('/', asyncHandler(async (req, res) => {
  const { data } = newPurchaseOrderSchema.parse(req.body);

  const result = await purchaseOrderService.createPurchaseOrder(data.sku, data.quantity);

  res.status(201).json({
    meta: createMeta('purchase_order_created'),
    data: {
      purchase_order: toPurchaseOrderSummary(result.order),
      hong_kong_notified: result.hongKongNotified,
      warning: result.hongKongNotified
        ? null
        : `Hong Kong has not received it yet (${result.hongKongError}); the warehouse keeps trying`,
    },
  });
}));

// Optional body of POST /api/purchase-orders/{po_number}/arrived: DHL may send its shipment id
const arrivedSchema = z.object({
  data: z.object({ shipment_id: z.string().min(1).optional() }).optional(),
}).optional();

// POST /api/purchase-orders/PO-2026-000044/arrived – called by DHL when it delivered a Hong Kong shipment at the
// warehouse (leg hk_to_warehouse). The purchase order becomes ARRIVED, so the warehouse page marks it as arrived
// in the goods receipt form. Answers 200 with the purchase order; calling it again changes nothing.
purchaseOrdersRouter.post('/:po_number/arrived', asyncHandler(async (req, res) => {
  const { po_number: poNumber } = poNumberParamsSchema.parse(req.params);
  arrivedSchema.parse(req.body);

  const order = await purchaseOrderService.markArrived(poNumber);

  res.json({
    meta: createMeta('purchase_order_arrived'),
    data: { purchase_order: toPurchaseOrderSummary(order) },
  });
}));

// POST /api/purchase-orders/PO-2026-000045/receipt – register the goods receipt of a Hong Kong shipment (WH-08, US-WH-09).
// Raises the stock in Middelburg (and so the available stock), tells the control tower (goods_received),
// then runs the low-stock check, so a SKU that is back above its reorder point loses its low-stock alert.
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
purchaseOrdersRouter.post('/:po_number/receipt', asyncHandler(async (req, res) => {
  const { po_number: poNumber } = poNumberParamsSchema.parse(req.params);
  const { data } = goodsReceiptSchema.parse(req.body);

  const result = await purchaseOrderService.receiveGoods(
    poNumber,
    data.lines.map((line) => ({ lineNumber: line.line_number, sku: line.sku, quantity: line.quantity })),
    data.operator_id ?? null,
  );

  // The receipt is already saved; a failing check is only logged
  try {
    await stockAlertService.checkLowStock(result.lines.map((line) => line.stockId), { reportChanges: true });
  } catch (error) {
    console.error('[warehouse] low-stock check after a goods receipt failed:', error);
  }

  const mismatches = result.lines.filter((line) => line.quantityMismatch).length;
  res.json({
    meta: createMeta('goods_received'),
    data: {
      po_number: poNumber,
      received_at: result.receivedAt.toISOString(),
      lines: result.lines.map((line) => ({
        line_number: line.lineNumber,
        sku: line.sku,
        requested_quantity: line.requestedQuantity,
        received_quantity: line.receivedQuantity,
        quantity_mismatch: line.quantityMismatch,
      })),
      control_tower_notified: result.controlTowerNotified,
      warning: result.controlTowerNotified
        ? null
        : `Goods received, but the control tower has not been told yet (${result.controlTowerError}); the warehouse keeps trying`,
      quantity_mismatches: mismatches,
    },
  });
}));
