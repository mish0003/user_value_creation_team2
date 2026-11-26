import { prisma } from '../lib/prisma.js';

export class OrderService {
  // Returns all orders with their lines, or only one order when an order number is given.
  // Newest order first; the lines of an order are sorted by line number.
  async getOrders(orderNumber?: string) {
    return prisma.order.findMany({
      where: orderNumber ? { orderNumber } : {},
      include: { items: { orderBy: { lineNumber: 'asc' } } },
      orderBy: { orderNumber: 'desc' },
    });
  }
}

export const orderService = new OrderService();
