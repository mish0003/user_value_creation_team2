import { Router } from 'express';
import { z } from 'zod';
import { eventService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { parseEvent } from '../lib/eventSchemas.js';

export const eventsRouter = Router();

const SERVICES = ['webshop', 'warehouse', 'hongkong', 'printing', 'dhl'] as const;

const feedQuerySchema = z.object({
  source: z.enum(SERVICES).optional(),
  order_number: z.string().regex(/^ORD-\d{4}-\d{6}$/, 'must look like ORD-2026-000123').optional(),
});

// POST /api/events – receive an event from any partner (contracts.md, section 5.5)
// 202 with data.event_id; a message_id that was already processed gets the same answer and changes nothing.
eventsRouter.post('/', asyncHandler(async (req, res) => {
  // parseEvent throws a ZodError for a wrong envelope, an unknown event type or missing data fields -> 400
  const event = parseEvent(req.body);

  const result = await eventService.receiveEvent(event);

  res.status(202).json({
    meta: createMeta('event_received'),
    data: { event_id: result.eventId, duplicate: result.duplicate },
  });
}));

// GET /api/events?source=dhl&order_number=ORD-2026-000123 – message feed, newest first (contracts.md, section 5.5)
eventsRouter.get('/', asyncHandler(async (req, res) => {
  const query = feedQuerySchema.parse(req.query);

  const events = await eventService.getEvents({ source: query.source, orderNumber: query.order_number });

  res.json({
    meta: createMeta('event_list'),
    data: {
      events: events.map((event) => ({
        event_id: event.id,
        received_at: event.receivedAt.toISOString(),
        // the full original envelope, as the partner sent it
        ...(JSON.parse(event.envelope) as { meta: unknown; data: unknown }),
      })),
    },
  });
}));
