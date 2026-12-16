import { prisma } from '../lib/prisma.js';

export class OrderService {
  async getOrders() {
    return prisma.order.findMany({
      where: { status: { not: 'delivered' } },
      orderBy: [{ lastUpdateAt: 'desc' }, { orderNumber: 'asc' }],
    });
  }
  async getCompletedOrders(query: string, offset: number, limit: number) {
    return prisma.order.findMany({
      where: { status: 'delivered', ...(query ? { orderNumber: { contains: query } } : {}) },
      orderBy: [{ lastUpdateAt: 'desc' }, { orderNumber: 'asc' }],
      skip: offset, take: limit + 1,
    });
  }
  // GetOrderStatus(orderId): use the same persisted projection as the overview.
  async getOrderStatus(orderNumber: string) {
    const order = await prisma.order.findUnique({ where: { orderNumber } });
    if (!order) return null;
    const related = { orderNumbers: { contains: `"${orderNumber}"` } };
    const [lastEvent, transitEvent] = await Promise.all([
      prisma.event.findFirst({ where: related, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }] }),
      prisma.event.findFirst({ where: { ...related, messageType: 'in_transit' }, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }] }),
    ]);
    const transit = transitEvent ? JSON.parse(transitEvent.envelope) as { data?: { eta?: unknown } } : null;
    return {
      order,
      lastEvent: lastEvent ? {
        message_type: lastEvent.messageType, source: lastEvent.source, sent_at: lastEvent.sentAt.toISOString(),
      } : null,
      eta: typeof transit?.data?.eta === 'string' ? transit.data.eta : null,
    };
  }
}
