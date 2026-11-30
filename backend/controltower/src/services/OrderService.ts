import { prisma } from '../lib/prisma.js';

export class OrderService {
  async getOrders() {
    return prisma.order.findMany({
      where: { status: { not: 'delivered' } },
      orderBy: [{ lastUpdateAt: 'desc' }, { orderNumber: 'asc' }],
    });
  }
}
