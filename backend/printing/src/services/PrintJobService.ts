import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { bookShipment, sendPrintedEvent } from './partnerClients.js';

// The result of "Printed / ready to ship", so the page can show what happened
export interface MarkPrintedResult {
  printJob: Awaited<ReturnType<typeof prisma.printJob.findUniqueOrThrow>>;
  controlTowerNotified: boolean;
  controlTowerError?: string;
}

export class PrintJobService {
  // Returns all print jobs, or only the jobs of one order when an order number is given.
  // Oldest first, so the operator knows which job to print next (US-PR-03).
  async getPrintJobs(orderNumber?: string) {
    return prisma.printJob.findMany({
      where: orderNumber ? { orderNumber } : {},
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  // "Printed / ready to ship" (use case specification Mark printed / ready to ship, steps 6–9)
  async markPrinted(printJobId: number): Promise<MarkPrintedResult> {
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

    // Steps 7–8: book one shipment at DHL for this print job (BR2)
    let shipmentId: string;
    try {
      shipmentId = await bookShipment(printedJob);
    } catch (error) {
      // E2: no booking, so no "printed" event either (BR4). The operator can click again to retry.
      const reason = error instanceof Error ? error.message : 'unknown error';
      throw new AppError(502, 'BOOKING_FAILED', `The print job is printed, but the DHL booking failed: ${reason}`);
    }

    const bookedJob = await prisma.printJob.update({ where: { id: printJobId }, data: { shipmentId } });

    // Step 9: tell the control tower, only after the booking succeeded (BR4)
    try {
      await sendPrintedEvent(bookedJob);
      return { printJob: bookedJob, controlTowerNotified: true };
    } catch (error) {
      // E3: the booking is kept; the page shows a warning
      const reason = error instanceof Error ? error.message : 'unknown error';
      return { printJob: bookedJob, controlTowerNotified: false, controlTowerError: reason };
    }
  }
}

export const printJobService = new PrintJobService();
