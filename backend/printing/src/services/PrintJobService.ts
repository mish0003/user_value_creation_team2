import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { oneAtATimePerOrder } from '../lib/orderLock.js';
import { toPrintNumber } from '../lib/printNumber.js';
import { toPhotoFileName } from '../lib/photoFileName.js';
import { isReprint } from '../lib/reprint.js';
import { STATUSES_A_BREAKDOWN_CAN_AFFECT } from '../types/index.js';
import {
  bookShipment,
  sendPrintBreakdownEvent,
  sendPrintedEvent,
  sendPrintRepairedEvent,
  sendPrintStartedEvent,
} from './partnerClients.js';
import { fetchPhoto, type Photo } from './photoClient.js';

type PrintJobRow = Awaited<ReturnType<typeof prisma.printJob.findUniqueOrThrow>>;

// The result of reporting a machine breakdown, so the page can show what happened
export interface BreakdownResult {
  printJobs: PrintJobRow[];
  controlTowerNotified: boolean;
  controlTowerError?: string;
}

// The result of reporting a repair, so the page can show what happened
export interface RepairResult {
  printJobs: PrintJobRow[];
  // Orders with no broken job left: only these are reported as repaired to the control tower
  repairedOrderNumbers: string[];
  controlTowerNotified: boolean;
  controlTowerError?: string;
}

// If an old status was not saved (should not happen), the blanks are there, so the job can be printed again
const STATUS_AFTER_REPAIR_IF_UNKNOWN = 'ready_to_print';

// The result of "Printed / ready to ship" (US-PR-06 + US-PR-09)
export interface PrintedResult {
  printJob: PrintJobRow;
  // How many jobs of the order still have to be printed. 0 = the whole order was booked at DHL.
  jobsStillToPrint: number;
  controlTowerNotified: boolean;
  controlTowerError?: string;
}

// The result of an action that also tells the control tower, so the page can show what happened
export interface MarkPrintedResult {
  printJob: PrintJobRow;
  controlTowerNotified: boolean;
  controlTowerError?: string;
}

// A new print job from the web shop (create_print_job, contracts.md 5.2), already checked by the route
export interface NewPrintJob {
  orderNumber: string;
  lineNumber: number;
  sku: string;
  productType: string;
  size: string | null;
  quantity: number;
  photoUrl: string | null;
  text: string | null;
  recipientName: string;
  street: string;
  houseNumber: string;
  postalCode: string;
  city: string;
  country: string;
}

// Prisma's error code for a unique constraint violation (here: the same order_number + line_number twice)
function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';
}

export class PrintJobService {
  // POST /api/print-jobs: a new print job from the web shop, waiting for the blanks (US-PR-02).
  // The print number is made from the id, but the database only gives the id after saving.
  // So both steps happen in one transaction: a job is never stored without its PRN- number.
  async createPrintJob(input: NewPrintJob): Promise<PrintJobRow> {
    try {
      return await prisma.$transaction(async (tx) => {
        // A temporary unique value, replaced in the next step
        const created = await tx.printJob.create({
          data: {
            ...input,
            photoFileName: toPhotoFileName(input.photoUrl), // US-PR-10: which photo file was used
            status: 'waiting_for_blanks',
            printNumber: `PENDING-${randomUUID()}`,
          },
        });
        return tx.printJob.update({
          where: { id: created.id },
          data: { printNumber: toPrintNumber(created.id) },
        });
      });
    } catch (error) {
      // One print job per order line. The web shop resends until it gets an answer,
      // and treats 409 DUPLICATE as "already delivered".
      if (isUniqueViolation(error)) {
        throw new AppError(
          409,
          'DUPLICATE',
          `A print job for ${input.orderNumber} line ${input.lineNumber} already exists`,
        );
      }
      throw error;
    }
  }

  // US-PR-11: the control tower chose "reprint" for a return. Printing copies the original print job
  // into a new job for the same order line, with the next reprint number.
  // It waits for other work on the same order, so two reprint requests never get the same reprint number.
  async createReprint(orderNumber: string, lineNumber: number): Promise<PrintJobRow> {
    return oneAtATimePerOrder(orderNumber, async () => {
      const original = await prisma.printJob.findUnique({
        where: { orderNumber_lineNumber_reprintNumber: { orderNumber, lineNumber, reprintNumber: 0 } },
      });
      if (!original) {
        throw new AppError(404, 'NOT_FOUND', `There is no print job for ${orderNumber} line ${lineNumber}`);
      }
      // A return is only possible after the product was printed and sent
      if (original.status !== 'printed') {
        throw new AppError(
          409,
          'INVALID_STATUS',
          `${orderNumber} line ${lineNumber} has status ${original.status}; only a printed job can be reprinted`,
        );
      }

      // The highest reprint number so far for this line (0 when there was no reprint yet)
      const lastJob = await prisma.printJob.findFirst({
        where: { orderNumber, lineNumber },
        orderBy: { reprintNumber: 'desc' },
      });
      const reprintNumber = (lastJob?.reprintNumber ?? 0) + 1;

      // Same product, photo, text and address as the original. Everything else starts fresh.
      return prisma.$transaction(async (tx) => {
        const created = await tx.printJob.create({
          data: {
            orderNumber: original.orderNumber,
            lineNumber: original.lineNumber,
            sku: original.sku,
            productType: original.productType,
            size: original.size,
            quantity: original.quantity,
            photoUrl: original.photoUrl,
            photoFileName: original.photoFileName, // US-PR-10: the reprint uses the same photo file (review #263)
            text: original.text,
            recipientName: original.recipientName,
            street: original.street,
            houseNumber: original.houseNumber,
            postalCode: original.postalCode,
            city: original.city,
            country: original.country,
            reprintNumber,
            // The print shop keeps spare blanks for returns, so a reprint does not wait for the warehouse
            status: 'ready_to_print',
            printNumber: `PENDING-${randomUUID()}`,
          },
        });
        return tx.printJob.update({
          where: { id: created.id },
          data: { printNumber: toPrintNumber(created.id) },
        });
      });
    });
  }

  // POST /api/print-jobs/blanks-ready: the warehouse picked the blanks for an order.
  // All jobs of that order that wait for blanks can now be printed. Returns how many jobs changed.
  async markBlanksReady(orderNumber: string): Promise<number> {
    const jobCount = await prisma.printJob.count({ where: { orderNumber } });
    if (jobCount === 0) {
      throw new AppError(404, 'NOT_FOUND', `There are no print jobs for ${orderNumber}`);
    }

    const result = await prisma.printJob.updateMany({
      where: { orderNumber, status: 'waiting_for_blanks' },
      data: { status: 'ready_to_print' },
    });
    return result.count;
  }

  // US-PR-07: the machine broke down. The chosen jobs get status machine_breakdown and the expected repair time,
  // and the control tower is told, so it can mark the affected orders.
  async reportBreakdown(printJobIds: number[], expectedRepairAt: Date, now = new Date()): Promise<BreakdownResult> {
    // The repair time must be in the future, otherwise the breakdown is already over
    if (expectedRepairAt <= now) {
      throw new AppError(400, 'VALIDATION_ERROR', 'The expected repair time must be in the future');
    }

    const jobs = await prisma.printJob.findMany({ where: { id: { in: printJobIds } }, orderBy: { id: 'asc' } });

    const foundIds = jobs.map((job) => job.id);
    const missingIds = printJobIds.filter((id) => !foundIds.includes(id));
    if (missingIds.length > 0) {
      throw new AppError(404, 'NOT_FOUND', `Print job(s) ${missingIds.join(', ')} do not exist`);
    }

    // Only jobs that are not printed yet (and not already broken) can be affected
    const notAffectable = jobs.filter((job) => !STATUSES_A_BREAKDOWN_CAN_AFFECT.includes(job.status));
    if (notAffectable.length > 0) {
      const list = notAffectable.map((job) => `${job.printNumber} (${job.status})`).join(', ');
      throw new AppError(409, 'INVALID_STATUS', `These print jobs cannot be affected by a breakdown: ${list}`);
    }

    // All jobs change together, or none. Each job remembers its status, so the repair can put it back.
    const brokenJobs = await prisma.$transaction(
      jobs.map((job) =>
        prisma.printJob.update({
          where: { id: job.id },
          data: { status: 'machine_breakdown', statusBeforeBreakdown: job.status, expectedRepairAt },
        }),
      ),
    );

    // If the control tower is down, the breakdown is still saved; the page shows a warning
    try {
      await sendPrintBreakdownEvent(brokenJobs, expectedRepairAt);
      return { printJobs: brokenJobs, controlTowerNotified: true };
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown error';
      return { printJobs: brokenJobs, controlTowerNotified: false, controlTowerError: reason };
    }
  }

  // US-PR-08: the machine is repaired for the chosen jobs. Each job goes back to the status it had before
  // the breakdown, and the control tower is told which orders have no broken job left.
  async reportRepaired(printJobIds: number[]): Promise<RepairResult> {
    const jobs = await prisma.printJob.findMany({ where: { id: { in: printJobIds } }, orderBy: { id: 'asc' } });

    const foundIds = jobs.map((job) => job.id);
    const missingIds = printJobIds.filter((id) => !foundIds.includes(id));
    if (missingIds.length > 0) {
      throw new AppError(404, 'NOT_FOUND', `Print job(s) ${missingIds.join(', ')} do not exist`);
    }

    // Only a job with a machine breakdown can be repaired
    const notBroken = jobs.filter((job) => job.status !== 'machine_breakdown');
    if (notBroken.length > 0) {
      const list = notBroken.map((job) => `${job.printNumber} (${job.status})`).join(', ');
      throw new AppError(409, 'INVALID_STATUS', `These print jobs have no machine breakdown: ${list}`);
    }

    // All jobs change together, or none: back to the old status, and the breakdown details are cleared
    const repairedJobs = await prisma.$transaction(
      jobs.map((job) =>
        prisma.printJob.update({
          where: { id: job.id },
          data: {
            status: job.statusBeforeBreakdown ?? STATUS_AFTER_REPAIR_IF_UNKNOWN,
            statusBeforeBreakdown: null,
            expectedRepairAt: null,
          },
        }),
      ),
    );

    // An order is only repaired when none of its jobs is still broken.
    // Otherwise the control tower would remove the alert while another job of the order still waits.
    const orderNumbers = [...new Set(repairedJobs.map((job) => job.orderNumber))];
    const stillBroken = await prisma.printJob.findMany({
      where: { orderNumber: { in: orderNumbers }, status: 'machine_breakdown' },
      select: { orderNumber: true },
    });
    const ordersStillBroken = stillBroken.map((job) => job.orderNumber);
    const repairedOrderNumbers = orderNumbers.filter((orderNumber) => !ordersStillBroken.includes(orderNumber));

    // Nothing to report when every order still has a broken job
    if (repairedOrderNumbers.length === 0) {
      return { printJobs: repairedJobs, repairedOrderNumbers, controlTowerNotified: true };
    }

    try {
      await sendPrintRepairedEvent(repairedOrderNumbers, repairedJobs.map((job) => job.id));
      return { printJobs: repairedJobs, repairedOrderNumbers, controlTowerNotified: true };
    } catch (error) {
      // The repair is still saved; the page shows a warning
      const reason = error instanceof Error ? error.message : 'unknown error';
      return { printJobs: repairedJobs, repairedOrderNumbers, controlTowerNotified: false, controlTowerError: reason };
    }
  }

  // "Start printing" button: ready_to_print -> started, and tell the control tower (US-PR-05)
  async startPrinting(printJobId: number): Promise<MarkPrintedResult> {
    const job = await prisma.printJob.findUnique({ where: { id: printJobId } });
    if (!job) {
      throw new AppError(404, 'NOT_FOUND', `Print job ${printJobId} does not exist`);
    }

    // Only a job whose blanks are ready can be started
    if (job.status !== 'ready_to_print') {
      throw new AppError(
        409,
        'INVALID_STATUS',
        `Print job ${printJobId} has status ${job.status}; only a job with status ready_to_print can be started`,
      );
    }

    const startedJob = await prisma.printJob.update({ where: { id: printJobId }, data: { status: 'started' } });

    // print_started only goes to the control tower feed. If the tower is down, the job is still started.
    try {
      await sendPrintStartedEvent(startedJob);
      return { printJob: startedJob, controlTowerNotified: true };
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown error';
      return { printJob: startedJob, controlTowerNotified: false, controlTowerError: reason };
    }
  }

  // The readable name of every status, from the status table, e.g. { ready_to_print: 'Ready to print' }.
  // The page shows these names, so the words come from one place: the database (#280).
  async getStatusLabels(): Promise<Record<string, string>> {
    const statuses = await prisma.printJobStatus.findMany();
    return Object.fromEntries(statuses.map((status) => [status.code, status.label]));
  }

  // Returns all print jobs, or only the jobs of one order when an order number is given.
  // Oldest first, so the operator knows which job to print next (US-PR-03).
  async getPrintJobs(orderNumber?: string) {
    const jobs = await prisma.printJob.findMany({
      where: orderNumber ? { orderNumber } : {},
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    // US-PR-11: reprints for returns first, so those customers get their replacement quickly.
    // sort() keeps the order of equal jobs, so inside each group the oldest job stays first.
    return jobs.sort((a, b) => Number(isReprint(b)) - Number(isReprint(a)));
  }

  // US-PR-04: one print job with everything the operator needs to print it
  async getPrintJob(printJobId: number): Promise<PrintJobRow> {
    const job = await prisma.printJob.findUnique({ where: { id: printJobId } });
    if (!job) {
      throw new AppError(404, 'NOT_FOUND', `Print job ${printJobId} does not exist`);
    }
    return job;
  }

  // US-PR-04: the customer photo of a print job, downloaded from the web shop
  async getPhoto(printJobId: number): Promise<Photo> {
    const job = await this.getPrintJob(printJobId);
    if (!job.photoUrl) {
      throw new AppError(404, 'NO_PHOTO', `Print job ${printJobId} has no photo`);
    }

    try {
      return await fetchPhoto(job.photoUrl);
    } catch (error) {
      // The web shop is down or does not have the photo (yet): a partner problem, so 502
      const reason = error instanceof Error ? error.message : String(error);
      throw new AppError(502, 'PHOTO_NOT_AVAILABLE', `The photo is not available: ${reason}`);
    }
  }

  // "Printed / ready to ship" (use case specification Mark printed / ready to ship, steps 6–9).
  // US-PR-09: DHL is booked once per order, when the LAST print job of the order is printed.
  async markPrinted(printJobId: number): Promise<PrintedResult> {
    const job = await prisma.printJob.findUnique({ where: { id: printJobId } });
    if (!job) {
      throw new AppError(404, 'NOT_FOUND', `Print job ${printJobId} does not exist`);
    }

    // Review of #234: clicks for the same order wait for each other, so the order is booked only once
    return oneAtATimePerOrder(job.orderNumber, () => this.markPrintedInOrder(printJobId));
  }

  // The steps of markPrinted. Runs for one order at a time, so it reads the job again:
  // another click for the same order may have changed it while this click was waiting.
  private async markPrintedInOrder(printJobId: number): Promise<PrintedResult> {
    const job = await prisma.printJob.findUnique({ where: { id: printJobId } });
    if (!job) {
      throw new AppError(404, 'NOT_FOUND', `Print job ${printJobId} does not exist`);
    }

    // E2 retry: the job is already printed, but the DHL booking failed last time
    const isBookingRetry = job.status === 'printed' && job.shipmentId === null;

    // BR1: only a job that is being printed can be marked as printed
    if (job.status !== 'started' && !isBookingRetry) {
      throw new AppError(
        409,
        'INVALID_STATUS',
        `Print job ${printJobId} has status ${job.status}; only a job with status started can be marked as printed`,
      );
    }

    // Step 6: the product is printed, so save that first. It stays printed even if DHL fails (E2).
    const printedJob = isBookingRetry
      ? job
      : await prisma.printJob.update({ where: { id: printJobId }, data: { status: 'printed' } });

    // US-PR-09: are all print jobs of this order printed now? If not, wait: nothing goes to DHL yet.
    const orderJobs = await prisma.printJob.findMany({
      where: { orderNumber: printedJob.orderNumber },
      orderBy: { lineNumber: 'asc' },
    });
    const jobsStillToPrint = orderJobs.filter((orderJob) => orderJob.status !== 'printed').length;
    if (jobsStillToPrint > 0) {
      return { printJob: printedJob, jobsStillToPrint, controlTowerNotified: false };
    }

    // The whole order is printed: one package with every job that has no shipment yet
    const jobsToShip = orderJobs.filter((orderJob) => orderJob.shipmentId === null);

    // Steps 7–8: book ONE shipment at DHL for the whole order
    let shipmentId: string;
    try {
      shipmentId = await bookShipment(jobsToShip);
    } catch (error) {
      // E2: no booking, so no "printed" event either (BR4). The operator can click again to retry.
      const reason = error instanceof Error ? error.message : 'unknown error';
      throw new AppError(502, 'BOOKING_FAILED', `The order is printed, but the DHL booking failed: ${reason}`);
    }

    // Every job of the package gets the same shipment number
    await prisma.printJob.updateMany({
      where: { id: { in: jobsToShip.map((jobToShip) => jobToShip.id) } },
      data: { shipmentId },
    });
    const bookedJob = { ...printedJob, shipmentId };

    // Step 9: tell the control tower once for the whole order, only after the booking succeeded (BR4)
    try {
      await sendPrintedEvent(jobsToShip);
      return { printJob: bookedJob, jobsStillToPrint: 0, controlTowerNotified: true };
    } catch (error) {
      // E3: the booking is kept; the page shows a warning
      const reason = error instanceof Error ? error.message : 'unknown error';
      return { printJob: bookedJob, jobsStillToPrint: 0, controlTowerNotified: false, controlTowerError: reason };
    }
  }
}

export const printJobService = new PrintJobService();
