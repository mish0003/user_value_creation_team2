import { prisma } from '../lib/prisma.js';

export class PrintJobService {
  // Returns all print jobs, or only the jobs of one order when an order number is given.
  // Sorted by order and line, so the list is always in the same order.
  async getPrintJobs(orderNumber?: string) {
    return prisma.printJob.findMany({
      where: orderNumber ? { orderNumber } : {},
      orderBy: [{ orderNumber: 'asc' }, { lineNumber: 'asc' }],
    });
  }
}

export const printJobService = new PrintJobService();
