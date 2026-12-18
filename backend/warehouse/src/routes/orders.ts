import { Router } from 'express';
import { z } from 'zod';
import { reservationService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { isValidOrderNumber } from '../lib/orderNumber.js';
import { toReservationSummary } from './reservations.js';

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
