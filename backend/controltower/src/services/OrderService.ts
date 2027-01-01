import { customerContact } from '../lib/customerContact.js';
import { deliveryEvidence } from '../lib/deliveryEvidence.js';
import type { Order } from '../generated/prisma/client.js';
import { prisma } from '../lib/prisma.js';

export class OrderService {
  async getOrders() {
    const orders = await prisma.order.findMany({
      where: { status: { not: 'delivered' } },
      orderBy: [{ lastUpdateAt: 'desc' }, { orderNumber: 'asc' }],
    });
    return this.withDelivery(orders);
  }
  async getCompletedOrders(query: string, offset: number, limit: number) {
    const orders = await prisma.order.findMany({
      where: { status: 'delivered', ...(query ? { orderNumber: { contains: query } } : {}) },
      orderBy: [{ lastUpdateAt: 'desc' }, { orderNumber: 'asc' }],
      skip: offset, take: limit + 1,
    });
    return this.withDelivery(orders);
  }
  private async withDelivery(orders: Order[]) {
    if (!orders.length) return [];
    const events = await prisma.event.findMany({ where: {
      source: 'dhl', messageType: { in: ['in_transit','delivered'] },
      OR: orders.map(order => ({ orderNumbers: { contains: `"${order.orderNumber}"` } })),
    } });
    return orders.map(order => ({ ...order, ...deliveryEvidence(order.orderNumber, events) }));
  }
  // GetOrderStatus(orderId): use the same persisted projection as the overview.
  async getOrderStatus(orderNumber: string) {
    const order = await prisma.order.findUnique({ where: { orderNumber } });
    if (!order) return null;
    const related = { orderNumbers: { contains: `"${orderNumber}"` } };
    const [lastEvent, deliveryEvents] = await Promise.all([
      prisma.event.findFirst({ where: related, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }] }),
      prisma.event.findMany({ where: { ...related, OR: [{source:'dhl',messageType:{in:['in_transit','delivered']}},{source:'webshop',messageType:'order_created'}] } }),
    ]);
    const evidence = deliveryEvidence(orderNumber, deliveryEvents);
    return {
      order,
      lastEvent: lastEvent ? {
        message_type: lastEvent.messageType, source: lastEvent.source, sent_at: lastEvent.sentAt.toISOString(),
      } : null,
      eta: evidence.eta, deliveredAt: evidence.deliveredAt, contact:customerContact(orderNumber,deliveryEvents),
    };
  }
}
