import { openCapacityDates } from '../lib/capacity.js';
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

    const orderNumbers = orderNumbersOf(event);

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
