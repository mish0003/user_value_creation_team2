import { openCapacityDates } from '../lib/capacity.js';
import { CUSTOMS_EVENTS, STATUS_AFFECTED_BY_CUSTOMS, openCustomsHolds, ordersMarkedForShipment, ordersNeedingSkus, skusOf } from '../lib/customs.js';
import { prisma } from '../lib/prisma.js';
import { orderNumbersOf, type ValidEvent } from '../lib/eventSchemas.js';
import { applyEvent } from '../lib/projection.js';

export interface ReceiveResult {
  eventId: number;
  duplicate: boolean; // true when this message_id was already processed before
}

export interface EventFilters {
  source?: string;
  orderNumber?: string;
}

// Prisma's error code for a unique constraint violation
function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';
}

export class EventService {
  // Stores an event and updates the orders it is about, in one transaction.
  // A message_id that was already processed changes nothing and returns the original event id (contracts.md, section 2).
  async receiveEvent(event: ValidEvent): Promise<ReceiveResult> {
    const existing = await prisma.event.findUnique({ where: { messageId: event.meta.message_id } });
    if (existing) return { eventId: existing.id, duplicate: true };

    // US-CT-05: a customs event names no orders; the control tower works out which orders it is about
    const orderNumbers = await this.orderNumbersFor(event);

    try {
      return await prisma.$transaction(async (tx) => {
        const stored = await tx.event.create({
          data: {
            messageId: event.meta.message_id,
            messageType: event.meta.message_type,
            source: event.meta.source,
            orderNumbers: JSON.stringify(orderNumbers),
            sentAt: new Date(event.meta.sent_at),
            envelope: JSON.stringify({ meta: event.meta, data: event.data }),
          },
        });

        for (const orderNumber of orderNumbers) {
          const current = await tx.order.findUnique({ where: { orderNumber } });
          const next = applyEvent(current, event, orderNumber);
          if (!next) continue;
          if (event.meta.message_type === 'capacity_shortage' || event.meta.message_type === 'capacity_shortage_ended') {
            const history = await tx.event.findMany({where:{messageType:{in:['capacity_shortage','capacity_shortage_ended']},orderNumbers:{contains:`"${orderNumber}"`}}});
            const exceptions = new Set<string>(JSON.parse(next.openExceptions));
            if(openCapacityDates(history).length)exceptions.add('carrier_capacity_shortage');else exceptions.delete('carrier_capacity_shortage');
            next.openExceptions=JSON.stringify([...exceptions]);
          }
          // US-CT-05: in_customs stays open while any hold that marked this order is not released,
          // and only while the order still waits in the warehouse
          if ((CUSTOMS_EVENTS as readonly string[]).includes(event.meta.message_type)) {
            const history = await tx.event.findMany({ where: { messageType: { in: [...CUSTOMS_EVENTS] }, orderNumbers: { contains: `"${orderNumber}"` } } });
            const exceptions = new Set<string>(JSON.parse(next.openExceptions));
            if (openCustomsHolds(history).length > 0 && next.status === STATUS_AFFECTED_BY_CUSTOMS) exceptions.add('in_customs');
            else exceptions.delete('in_customs');
            next.openExceptions = JSON.stringify([...exceptions]);
          }

          if (current) {
            await tx.order.update({ where: { orderNumber }, data: next });
          } else {
            await tx.order.create({ data: next });
          }
        }

        return { eventId: stored.id, duplicate: false };
      });
    } catch (error) {
      // The same message arrived twice at the same moment: the other request stored it first
      if (isUniqueViolation(error)) {
        const stored = await prisma.event.findUnique({ where: { messageId: event.meta.message_id } });
        if (stored) return { eventId: stored.id, duplicate: true };
      }
      throw error;
    }
  }

  // The orders an event is about. Partner events name them; a customs event does not (US-CT-05):
  // - customs_hold: the orders that still wait in the warehouse and need a SKU on the held shipment
  // - customs_released: the orders the holds of that shipment marked and that still show in_customs
  //   (an order that was sent to print meanwhile is left alone)
  private async orderNumbersFor(event: ValidEvent): Promise<string[]> {
    const type = event.meta.message_type;
    if (type === 'customs_hold') {
      const waiting = await prisma.order.findMany({ where: { status: STATUS_AFFECTED_BY_CUSTOMS }, select: { orderNumber: true } });
      const orderCreated = await prisma.event.findMany({
        where: { messageType: 'order_created', orderNumbers: { in: waiting.map((order) => JSON.stringify([order.orderNumber])) } },
      });
      return ordersNeedingSkus(orderCreated, skusOf(event.data));
    }
    if (type === 'customs_released') {
      const holds = await prisma.event.findMany({ where: { messageType: 'customs_hold' } });
      const marked = ordersMarkedForShipment(holds, event.data.asn_number as string);
      const stillInCustoms = await prisma.order.findMany({
        where: { orderNumber: { in: marked }, openExceptions: { contains: '"in_customs"' } },
        select: { orderNumber: true },
      });
      return stillInCustoms.map((order) => order.orderNumber).sort();
    }
    return orderNumbersOf(event);
  }

  // The message feed, newest first. Both filters are optional.
  async getEvents(filters: EventFilters = {}) {
    return prisma.event.findMany({
      where: {
        ...(filters.source ? { source: filters.source } : {}),
        // order_numbers is a JSON array as text, e.g. ["ORD-2026-000123"]; the quotes make the match exact
        ...(filters.orderNumber ? { orderNumbers: { contains: `"${filters.orderNumber}"` } } : {}),
      },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    });
  }
}
