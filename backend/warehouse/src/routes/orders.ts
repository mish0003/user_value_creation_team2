import { Router } from 'express';
import { z } from 'zod';
import { reservationService, returnService, stockAlertService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { isValidOrderNumber } from '../lib/orderNumber.js';
import { toReservationSummary } from './reservations.js';
import { canBeReturned, RETURN_CONDITIONS, returnableQuantity } from '../lib/returns.js';
import type { ReturnLineSummary } from '../types/index.js';

export const ordersRouter = Router();

const orderNumberParamsSchema = z.object({
  order_number: z.string().refine(isValidOrderNumber, 'order_number must look like ORD-2026-000123'),
});

// Optional body: the name of the warehouse user, saved as operator_id on the stock movement.
// The warehouse has no login, so it is free text (warehouse ERD).
const sentToPrintSchema = z.object({
  data: z.object({
    operator_id: z.string().trim().min(1).max(100).optional(),
  }).optional(),
}).optional();

// POST /api/orders/ORD-2026-000123/sent-to-print – the "Sent to print" button (T17, WH-09).
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
ordersRouter.post('/:order_number/sent-to-print', asyncHandler(async (req, res) => {
  const { order_number: orderNumber } = orderNumberParamsSchema.parse(req.params);
  const body = sentToPrintSchema.parse(req.body);

  const result = await reservationService.sendOrderToPrint(orderNumber, body?.data?.operator_id ?? null);

  // Only filled when DHL or the control tower could not be reached; the blanks stay picked
  const problems = [
    result.dhlBooked ? null : `DHL was not booked to bring them to printing (${result.dhlError})`,
    result.controlTowerNotified ? null : `the control tower was not told (${result.controlTowerError})`,
  ].filter(Boolean);

  res.json({
    meta: createMeta('sent_to_print'),
    data: {
      order_number: orderNumber,
      reservations: result.reservations.map(toReservationSummary),
      dhl_booked: result.dhlBooked,
      dhl_shipment_id: result.dhlShipmentId ?? null,
      control_tower_notified: result.controlTowerNotified,
      warning: problems.length === 0 ? null : `Blanks picked, but ${problems.join(' and ')}`,
    },
  });
}));

// Body of POST /api/orders/{order_number}/returns in the meta/data format; only "data" is used.
// One entry per returned product: the order line, how many came back and SELLABLE or WRITTEN_OFF.
// The same line may appear twice with different conditions (e.g. 1 sellable and 1 broken mug).
const returnsSchema = z.object({
  data: z.object({
    lines: z.array(z.object({
      line_number: z.number().int().positive(),
      quantity: z.number().int().positive(),
      condition: z.enum(RETURN_CONDITIONS),
    })).min(1, 'a return needs at least one returned product'),
    operator_id: z.string().trim().min(1).max(100).optional(),
  }),
}).superRefine((body, ctx) => {
  // A line with the same condition twice is one entry with a higher quantity
  const seen = new Set<string>();
  body.data.lines.forEach((line, index) => {
    const key = `${line.line_number}:${line.condition}`;
    if (seen.has(key)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['data', 'lines', index],
        message: `line_number ${line.line_number} appears twice as ${line.condition}`,
      });
    }
    seen.add(key);
  });
});

// Turns an order line with its returns into JSON fields (snake_case)
function toReturnLineSummary(row: {
  lineNumber: number;
  quantity: number;
  status: string;
  stock: { sku: string };
  returns: { quantity: number }[];
}): ReturnLineSummary {
  const shipped = canBeReturned(row.status) ? row.quantity : 0;
  const returned = row.returns.reduce((sum, r) => sum + r.quantity, 0);
  return {
    line_number: row.lineNumber,
    sku: row.stock.sku,
    status: row.status,
    quantity_shipped: shipped,
    quantity_returned: returned,
    returnable_quantity: returnableQuantity(shipped, returned),
  };
}

// GET /api/orders/ORD-2026-000102/returns – the order's lines and how many can still come back (WH-11, US-WH-11).
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
ordersRouter.get('/:order_number/returns', asyncHandler(async (req, res) => {
  const { order_number: orderNumber } = orderNumberParamsSchema.parse(req.params);

  const lines = await returnService.getOrderReturns(orderNumber);

  res.json({
    meta: createMeta('order_returns'),
    data: { order_number: orderNumber, lines: lines.map(toReturnLineSummary) },
  });
}));

// POST /api/orders/ORD-2026-000102/returns – register returned products as sellable or written off (WH-11, US-WH-11).
// Sellable products go back into the stock on hand, so the available stock goes up straight away; the low-stock
// check then runs, so a SKU that is back above its reorder point loses its low-stock alert.
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
ordersRouter.post('/:order_number/returns', asyncHandler(async (req, res) => {
  const { order_number: orderNumber } = orderNumberParamsSchema.parse(req.params);
  const { data } = returnsSchema.parse(req.body);

  const registered = await returnService.registerReturns(
    orderNumber,
    data.lines.map((line) => ({ lineNumber: line.line_number, quantity: line.quantity, condition: line.condition })),
    data.operator_id ?? null,
  );

  // The returns are already saved; a failing check is only logged
  const sellableStockIds = registered.filter((r) => r.condition === 'SELLABLE').map((r) => r.stockId);
  if (sellableStockIds.length > 0) {
    try {
      await stockAlertService.checkLowStock(sellableStockIds, { reportChanges: true });
    } catch (error) {
      console.error('[warehouse] low-stock check after a return failed:', error);
    }
  }

  const lines = await returnService.getOrderReturns(orderNumber);
  res.json({
    meta: createMeta('returns_registered'),
    data: {
      order_number: orderNumber,
      registered: registered.map((r) => ({ line_number: r.lineNumber, sku: r.sku, quantity: r.quantity, condition: r.condition })),
      lines: lines.map(toReturnLineSummary),
    },
  });
}));
