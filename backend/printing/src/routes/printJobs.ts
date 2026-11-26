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

// Turns a database row into the JSON fields from contracts.md (snake_case, ISO dates)
function toPrintJobSummary(job: {
  id: number;
  orderNumber: string;
  lineNumber: number;
  status: string;
  updatedAt: Date;
}): PrintJobSummary {
  return {
    print_job_id: job.id,
    order_number: job.orderNumber,
    line_number: job.lineNumber,
    status: job.status,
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
