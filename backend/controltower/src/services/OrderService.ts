import { prisma } from '../lib/prisma.js';

export class OrderService {
  async getOrders() {
    return prisma.order.findMany({
      orderBy: [{ lastUpdateAt: 'desc' }, { orderNumber: 'asc' }],
    });
  }
}
