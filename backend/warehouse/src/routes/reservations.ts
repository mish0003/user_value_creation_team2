import { Router } from 'express';
import { z } from 'zod';
import { reservationService, stockAlertService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { AppError } from '../lib/errors.js';
import { isValidOrderNumber } from '../lib/orderNumber.js';
import { isValidSku, SKU_FORMAT_MESSAGE } from '../lib/sku.js';
import type { ReservationSummary } from '../types/index.js';

export const reservationsRouter = Router();

const orderNumberSchema = z.string().refine(isValidOrderNumber, 'order_number must look like ORD-2026-000123');

// Body of POST /api/reservations in the meta/data format (contracts.md 5.1); only "data" is used
const createReservationSchema = z.object({
  data: z.object({
    order_number: orderNumberSchema,
    lines: z.array(z.object({
      line_number: z.number().int().positive(),
      sku: z.string().refine(isValidSku, SKU_FORMAT_MESSAGE), // WH-01: e.g. SKU02LW
      quantity: z.number().int().positive(), // at least 1
    })).min(1, 'an order needs at least one line'),
  }),
}).superRefine((body, ctx) => {
  // Use case step 3: every line_number may appear only once in an order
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
});

// order_number is optional: without it, all reservations are returned (for the warehouse page)
const reservationQuerySchema = z.object({
  order_number: orderNumberSchema.optional(),
});

// Runs the low-stock check (US-WH-07) after the answer is sent, so the web shop never waits for the control tower
// (use case "Check & reserve stock", NF5). A failure is logged and never reaches the caller.
function checkLowStockInBackground(stockIds: number[]): void {
  if (stockIds.length === 0) return;
  Promise.resolve()
    .then(() => stockAlertService.checkLowStock(stockIds))
    .catch((error) => console.error('[warehouse] low-stock check failed:', error));
}

// Turns a database row into the JSON fields from contracts.md (snake_case, ISO dates)
export function toReservationSummary(row: {
  reservationRef: string;
  orderNumber: string;
  lineNumber: number;
  quantity: number;
  status: string;
  updatedAt: Date;
  stock: { sku: string };
}): ReservationSummary {
  return {
    reservation_ref: row.reservationRef,
    order_number: row.orderNumber,
    line_number: row.lineNumber,
    sku: row.stock.sku,
    quantity: row.quantity,
    status: row.status,
    updated_at: row.updatedAt.toISOString(),
  };
}

// POST /api/reservations – reserve stock for an order, all lines together or none (WH-04, contracts.md 5.1)
reservationsRouter.post('/', asyncHandler(async (req, res) => {
  const { data } = createReservationSchema.parse(req.body);

  const reservations = await reservationService.reserveOrder(data.order_number, data.lines);

  res.status(201).json({
    meta: createMeta('reservation_created'),
    data: {
      order_number: data.order_number,
      reservations: reservations.map((row) => ({
        line_number: row.lineNumber,
        reservation_ref: row.reservationRef,
        sku: row.stock.sku,
        quantity: row.quantity,
      })),
    },
  });

  // The reserved SKUs have less available stock now: they may have dropped below their reorder point
  checkLowStockInBackground(reservations.map((row) => row.stockId));
}));

// GET /api/reservations?order_number=ORD-2026-000123 – reservation status (WH-15, contracts.md 5.1)
reservationsRouter.get('/', asyncHandler(async (req, res) => {
  const query = reservationQuerySchema.parse(req.query);

  const reservations = await reservationService.getReservations(query.order_number);
  if (query.order_number && reservations.length === 0) {
    throw new AppError(404, 'NOT_FOUND', `Order ${query.order_number} has no reservations`);
  }

  res.json({
    meta: createMeta('reservation_list'),
    data: { reservations: reservations.map(toReservationSummary) },
  });
}));

// DELETE /api/reservations/RES-000881 – release a reservation (WH-04, contracts.md 5.1): 204 without a body
reservationsRouter.delete('/:reservation_ref', asyncHandler(async (req, res) => {
  const stockId = await reservationService.releaseReservation(String(req.params.reservation_ref));
  res.status(204).end();

  // The stock is available again: an open low-stock alert may be resolved
  if (stockId !== null) checkLowStockInBackground([stockId]);
}));
