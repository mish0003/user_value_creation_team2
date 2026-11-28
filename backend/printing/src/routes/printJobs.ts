import { Router } from 'express';
import { z } from 'zod';
import { printJobService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { isValidOrderNumber } from '../lib/orderNumber.js';
import type { PrintJobSummary } from '../types/index.js';

export const printJobsRouter = Router();

// order_number is optional. When it is given, it must follow the order number rule.
const printJobQuerySchema = z.object({
  order_number: z
    .string()
    .refine(isValidOrderNumber, 'order_number must look like ORD-2026-000123')
    .optional(),
});

// The print job id in the path must be a positive whole number
const printJobIdSchema = z.object({
  id: z.coerce.number().int().positive(),
});

// Turns a database row into the JSON fields from contracts.md (snake_case, ISO dates)
function toPrintJobSummary(job: {
  id: number;
  orderNumber: string;
  lineNumber: number;
  sku: string;
  status: string;
  shipmentId: string | null;
  updatedAt: Date;
}): PrintJobSummary {
  return {
    print_job_id: job.id,
    order_number: job.orderNumber,
    line_number: job.lineNumber,
    sku: job.sku,
    status: job.status,
    shipment_id: job.shipmentId,
    updated_at: job.updatedAt.toISOString(),
  };
}

// GET /api/print-jobs?order_number=ORD-2026-000123 – print job status (PR-08)
printJobsRouter.get('/', asyncHandler(async (req, res) => {
  // parse() throws a ZodError for a wrong order_number; the error handler turns it into a 400
  const query = printJobQuerySchema.parse(req.query);

  const printJobs = await printJobService.getPrintJobs(query.order_number);

  res.json({
    meta: createMeta('print_job_list'),
    data: { print_jobs: printJobs.map(toPrintJobSummary) },
  });
}));

// POST /api/print-jobs/{id}/printed – the "Printed / ready to ship" button (T18, US-PR-06).
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
printJobsRouter.post('/:id/printed', asyncHandler(async (req, res) => {
  const { id } = printJobIdSchema.parse(req.params);

  const result = await printJobService.markPrinted(id);

  res.json({
    meta: createMeta('print_job_printed'),
    data: {
      print_job: toPrintJobSummary(result.printJob),
      control_tower_notified: result.controlTowerNotified,
      // Only filled when the control tower could not be reached (E3)
      warning: result.controlTowerNotified
        ? null
        : `Shipment booked, but the control tower was not told: ${result.controlTowerError}`,
    },
  });
}));
