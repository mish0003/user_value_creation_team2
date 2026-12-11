import { Router } from 'express';
import { z } from 'zod';
import { printJobService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { isValidOrderNumber } from '../lib/orderNumber.js';
import { isReprint } from '../lib/reprint.js';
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

const orderNumberSchema = z.string().refine(isValidOrderNumber, 'order_number must look like ORD-2026-000123');

// The Address object from contracts.md, section 2
const addressSchema = z.object({
  recipient_name: z.string().min(1),
  street: z.string().min(1),
  house_number: z.string().min(1),
  postal_code: z.string().min(1),
  city: z.string().min(1),
  country: z.string().min(1),
});

// create_print_job from the web shop (contracts.md 5.2). Paths start with "data", so errors say e.g. "data.sku".
const createPrintJobSchema = z.object({
  data: z.object({
    order_number: orderNumberSchema,
    line_number: z.number().int().positive(),
    sku: z.string().min(1),
    product_type: z.string().min(1),
    size: z.string().min(1).nullable(), // null for a product without a size
    quantity: z.number().int().positive(),
    photo_url: z.string().min(1).nullable().optional(), // may be null (contracts.md 5.2)
    text: z.string().nullable().optional(),
    delivery_address: addressSchema,
  }),
});

// US-PR-11: create_reprint_job from the control tower, after the operator chose "reprint" for a return
const createReprintSchema = z.object({
  data: z.object({
    order_number: orderNumberSchema,
    line_number: z.number().int().positive(),
  }),
});

// blanks_ready from the warehouse (contracts.md 5.2)
const blanksReadySchema = z.object({
  data: z.object({ order_number: orderNumberSchema }),
});

// US-PR-07: the affected print jobs and the expected repair time, chosen on the printing page
const breakdownSchema = z.object({
  data: z.object({
    print_job_ids: z.array(z.number().int().positive()).min(1, 'Choose at least one affected print job'),
    expected_repair_at: z.string().datetime({ offset: true, message: 'expected_repair_at must be a time like 2026-12-04T14:00:00Z' }),
  }),
});

// US-PR-08: the print jobs whose machine is repaired, chosen on the printing page
const repairedSchema = z.object({
  data: z.object({
    print_job_ids: z.array(z.number().int().positive()).min(1, 'Choose at least one repaired print job'),
  }),
});

// Turns a database row into the JSON fields from contracts.md (snake_case, ISO dates).
// statusLabels comes from the status table, so the page can show a readable status (#280).
function toPrintJobSummary(statusLabels: Record<string, string>, job: {
  id: number;
  printNumber: string;
  orderNumber: string;
  lineNumber: number;
  sku: string;
  status: string;
  shipmentId: string | null;
  expectedRepairAt: Date | null;
  photoUrl: string | null;
  photoFileName: string | null;
  reprintNumber: number;
  updatedAt: Date;
}): PrintJobSummary {
  return {
    print_job_id: job.id,
    print_number: job.printNumber,
    order_number: job.orderNumber,
    line_number: job.lineNumber,
    sku: job.sku,
    status: job.status,
    status_label: statusLabels[job.status] ?? job.status, // the code itself if a label is missing
    shipment_id: job.shipmentId,
    expected_repair_at: job.expectedRepairAt ? job.expectedRepairAt.toISOString() : null,
    photo_file_name: job.photoFileName,
    has_photo: job.photoUrl !== null, // #280: the queue only loads a small photo when there is one
    is_reprint: isReprint(job),
    reprint_number: job.reprintNumber, // 0 = normal job, 2 = the second reprint (#280: "Reprint #2")
    updated_at: job.updatedAt.toISOString(),
  };
}

// GET /api/print-jobs?order_number=ORD-2026-000123 – print job status (PR-08)
printJobsRouter.get('/', asyncHandler(async (req, res) => {
  // parse() throws a ZodError for a wrong order_number; the error handler turns it into a 400
  const query = printJobQuerySchema.parse(req.query);

  const printJobs = await printJobService.getPrintJobs(query.order_number);
  const statusLabels = await printJobService.getStatusLabels();

  res.json({
    meta: createMeta('print_job_list'),
    data: { print_jobs: printJobs.map((job) => toPrintJobSummary(statusLabels, job)) },
  });
}));

// POST /api/print-jobs – new print job, sent by the web shop (PR-01, WS-15, contracts.md 5.2)
printJobsRouter.post('/', asyncHandler(async (req, res) => {
  const { data } = createPrintJobSchema.parse(req.body);

  const printJob = await printJobService.createPrintJob({
    orderNumber: data.order_number,
    lineNumber: data.line_number,
    sku: data.sku,
    productType: data.product_type,
    size: data.size,
    quantity: data.quantity,
    photoUrl: data.photo_url ?? null,
    text: data.text ?? null,
    recipientName: data.delivery_address.recipient_name,
    street: data.delivery_address.street,
    houseNumber: data.delivery_address.house_number,
    postalCode: data.delivery_address.postal_code,
    city: data.delivery_address.city,
    country: data.delivery_address.country,
  });

  res.status(201).json({
    meta: createMeta('print_job_created'),
    data: { print_job_id: printJob.id, status: printJob.status },
  });
}));

// POST /api/print-jobs/reprint – a reprint for a return, sent by the control tower (US-PR-11)
printJobsRouter.post('/reprint', asyncHandler(async (req, res) => {
  const { data } = createReprintSchema.parse(req.body);

  const reprint = await printJobService.createReprint(data.order_number, data.line_number);

  res.status(201).json({
    meta: createMeta('reprint_job_created'),
    data: {
      print_job_id: reprint.id,
      print_number: reprint.printNumber,
      reprint_number: reprint.reprintNumber,
      status: reprint.status,
    },
  });
}));

// POST /api/print-jobs/blanks-ready – blanks picked, sent by the warehouse (WH-09, contracts.md 5.2)
printJobsRouter.post('/blanks-ready', asyncHandler(async (req, res) => {
  const { data } = blanksReadySchema.parse(req.body);

  const updatedCount = await printJobService.markBlanksReady(data.order_number);

  res.json({
    meta: createMeta('blanks_ready_received'),
    data: { order_number: data.order_number, ready_to_print: updatedCount },
  });
}));

// POST /api/print-jobs/breakdown – "Report machine breakdown" (US-PR-07), our own frontend endpoint
printJobsRouter.post('/breakdown', asyncHandler(async (req, res) => {
  const { data } = breakdownSchema.parse(req.body);
  // The same job chosen twice counts once
  const printJobIds = [...new Set(data.print_job_ids)];

  const result = await printJobService.reportBreakdown(printJobIds, new Date(data.expected_repair_at));
  const statusLabels = await printJobService.getStatusLabels();

  res.json({
    meta: createMeta('print_breakdown_reported'),
    data: {
      print_jobs: result.printJobs.map((job) => toPrintJobSummary(statusLabels, job)),
      control_tower_notified: result.controlTowerNotified,
      warning: result.controlTowerNotified
        ? null
        : `Breakdown saved, but the control tower was not told: ${result.controlTowerError}`,
    },
  });
}));

// POST /api/print-jobs/repaired – "Machine repaired" (US-PR-08), our own frontend endpoint
printJobsRouter.post('/repaired', asyncHandler(async (req, res) => {
  const { data } = repairedSchema.parse(req.body);
  // The same job chosen twice counts once
  const printJobIds = [...new Set(data.print_job_ids)];

  const result = await printJobService.reportRepaired(printJobIds);
  const statusLabels = await printJobService.getStatusLabels();

  res.json({
    meta: createMeta('print_repair_reported'),
    data: {
      print_jobs: result.printJobs.map((job) => toPrintJobSummary(statusLabels, job)),
      repaired_order_numbers: result.repairedOrderNumbers,
      control_tower_notified: result.controlTowerNotified,
      warning: result.controlTowerNotified
        ? null
        : `Repair saved, but the control tower was not told: ${result.controlTowerError}`,
    },
  });
}));

// POST /api/print-jobs/{id}/start – the "Start printing" button (US-PR-05), our own frontend endpoint
printJobsRouter.post('/:id/start', asyncHandler(async (req, res) => {
  const { id } = printJobIdSchema.parse(req.params);

  const result = await printJobService.startPrinting(id);
  const statusLabels = await printJobService.getStatusLabels();

  res.json({
    meta: createMeta('print_job_started'),
    data: {
      print_job: toPrintJobSummary(statusLabels, result.printJob),
      control_tower_notified: result.controlTowerNotified,
      warning: result.controlTowerNotified
        ? null
        : `Printing started, but the control tower was not told: ${result.controlTowerError}`,
    },
  });
}));

// POST /api/print-jobs/{id}/printed – the "Printed / ready to ship" button (T18, US-PR-06).
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
printJobsRouter.post('/:id/printed', asyncHandler(async (req, res) => {
  const { id } = printJobIdSchema.parse(req.params);

  const result = await printJobService.markPrinted(id);
  const statusLabels = await printJobService.getStatusLabels();

  // US-PR-09: when other jobs of the order still have to be printed, nothing was booked yet
  const orderBooked = result.jobsStillToPrint === 0;

  res.json({
    meta: createMeta('print_job_printed'),
    data: {
      print_job: toPrintJobSummary(statusLabels, result.printJob),
      jobs_still_to_print: result.jobsStillToPrint,
      control_tower_notified: result.controlTowerNotified,
      // Only filled when the order was booked but the control tower could not be reached (E3)
      warning: orderBooked && !result.controlTowerNotified
        ? `Shipment booked, but the control tower was not told: ${result.controlTowerError}`
        : null,
    },
  });
}));

// GET /api/print-jobs/{id} – open one print job (US-PR-04), our own frontend endpoint.
// The text is sent exactly as the customer entered it, so the operator prints exactly what was ordered.
printJobsRouter.get('/:id', asyncHandler(async (req, res) => {
  const { id } = printJobIdSchema.parse(req.params);

  const job = await printJobService.getPrintJob(id);
  const statusLabels = await printJobService.getStatusLabels();

  res.json({
    meta: createMeta('print_job_detail'),
    data: {
      print_job: {
        ...toPrintJobSummary(statusLabels, job),
        product_type: job.productType,
        size: job.size,
        quantity: job.quantity,
        text: job.text,
        // The page loads the photo through the photo endpoint below; the web shop address is only reachable inside Docker
        has_photo: job.photoUrl !== null,
      },
    },
  });
}));

// GET /api/print-jobs/{id}/photo – the customer photo at full size (US-PR-04).
// Not JSON but the image itself, so the page can show it and the operator can download it.
printJobsRouter.get('/:id/photo', asyncHandler(async (req, res) => {
  const { id } = printJobIdSchema.parse(req.params);

  const photo = await printJobService.getPhoto(id);

  res.type(photo.contentType).send(photo.bytes);
}));
