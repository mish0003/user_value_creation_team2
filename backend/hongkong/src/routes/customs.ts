import { Router } from 'express';
import { z } from 'zod';
import { customsService } from '../services/index.js';
import type { CustomsResult } from '../services/CustomsService.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { isValidPoNumber } from '../lib/purchaseOrders.js';
import { isTodayOrLater, isValidDate } from '../lib/customs.js';
import { toPurchaseOrderDetail } from './purchaseOrders.js';

// The demo customs hold and release for our own page (contracts.md, section 5: services add their own frontend endpoints)
export const customsRouter = Router();

const paramsSchema = z.object({
  po_number: z.string().refine(isValidPoNumber, 'po_number must look like PO-2026-000045'),
});

// Built per request, so "today" is the day of the request
function holdBodySchema(now: Date) {
  return z.object({
    customs_location: z.string().trim().min(1, 'Enter where customs holds the shipment').max(100),
    expected_release_date: z.string()
      .refine(isValidDate, 'expected_release_date must be a date like 2026-12-12')
      // Only checked for a real date, so a wrong date gets one message instead of two
      .refine((value) => !isValidDate(value) || isTodayOrLater(value, now), 'expected_release_date cannot be in the past'),
  });
}

// What Hold and Release answer: the purchase order with its shipments, and whether the control tower was told
function customsAnswer(result: CustomsResult, warning: string) {
  return {
    meta: createMeta('customs_result'),
    data: {
      purchase_order: toPurchaseOrderDetail(result.purchaseOrder),
      control_tower_notified: result.controlTowerNotified,
      // Only filled when the control tower could not be reached; the change itself is saved and the outbox
      // sends the message again every 10 seconds (S3-17)
      warning: result.controlTowerNotified ? null : `${warning}: ${result.controlTowerError}. It is sent again automatically.`,
    },
  };
}

// POST /api/purchase-orders/{po_number}/customs-hold – US-HK-09: customs holds the shipment.
// Body: { "customs_location": "Port of Rotterdam", "expected_release_date": "2026-12-12" }
customsRouter.post('/:po_number/customs-hold', asyncHandler(async (req, res) => {
  const { po_number: poNumber } = paramsSchema.parse(req.params);
  const now = new Date();
  const body = holdBodySchema(now).parse(req.body ?? {});

  const result = await customsService.placeHold(poNumber, {
    customsLocation: body.customs_location,
    expectedReleaseDate: body.expected_release_date,
  }, now);
  res.json(customsAnswer(result, 'The customs hold is saved, but the control tower was not told yet'));
}));

// POST /api/purchase-orders/{po_number}/customs-release – US-HK-10: customs releases the shipment
customsRouter.post('/:po_number/customs-release', asyncHandler(async (req, res) => {
  const { po_number: poNumber } = paramsSchema.parse(req.params);
  const result = await customsService.release(poNumber);
  res.json(customsAnswer(result, 'The release is saved, but the control tower was not told yet'));
}));
