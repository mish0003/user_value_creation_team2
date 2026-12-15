import { Router } from 'express';
import { z } from 'zod';
import { shipmentService, outboxService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';

export const capacityRouter = Router();

const reportShortageSchema = z.object({
  capacity_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  reason: z.string().min(1).optional(),
  shipment_ids: z.array(z.string().min(1)).min(1).optional(),
});

const endShortageSchema = z.object({
  capacity_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  new_eta: z.string().datetime({ offset: true, message: 'Use an ISO 8601 timestamp' }).optional(),
});

// GET /api/capacity/shortages - list currently open capacity shortages
capacityRouter.get('/shortages', asyncHandler(async (_req, res) => {
  const shortages = await shipmentService.getActiveShortages();

  res.json({
    meta: createMeta('capacity_shortage_list'),
    data: { shortages },
  });
}));

// POST /api/capacity/shortage - report a capacity shortage on a date (US-LSP-14)
capacityRouter.post('/shortage', asyncHandler(async (req, res) => {
  const body = reportShortageSchema.parse(req.body);
  const reason = body.reason ?? 'Vans available, no drivers';

  const { affected, outboxMessages } = await shipmentService.reportCapacityShortage(
    body.capacity_date,
    reason,
    body.shipment_ids,
  );

  if (affected.length === 0) {
    res.status(404).json({
      meta: createMeta('error'),
      error: {
        code: 'NOT_FOUND',
        message: `No open shipments found for ${body.capacity_date}`,
      },
    });
    return;
  }

  const deliveries = await outboxService.deliverNow(outboxMessages);
  const ctSent = deliveries.find((d) => d.target === 'controltower')?.delivered === true;

  res.status(201).json({
    meta: createMeta('capacity_shortage_reported'),
    data: {
      capacity_date: body.capacity_date,
      reason,
      affected_shipments: affected.map((s) => ({
        shipment_id: s.shipmentId,
        order_number: s.orderNumber,
        status: s.status,
      })),
      control_tower_notified: ctSent,
      warning: ctSent
        ? null
        : 'Shortage recorded. Control tower is not reachable right now, it will be retried automatically.',
    },
  });
}));

// POST /api/capacity/shortage/end - end an active capacity shortage (US-LSP-18)
capacityRouter.post('/shortage/end', asyncHandler(async (req, res) => {
  const body = endShortageSchema.parse(req.body);
  const newEta = body.new_eta ? new Date(body.new_eta) : undefined;
  const { affected, outboxMessages } = await shipmentService.endCapacityShortage(body.capacity_date, newEta);

  if (affected.length === 0) {
    res.status(404).json({
      meta: createMeta('error'),
      error: {
        code: 'NOT_FOUND',
        message: `No active capacity shortage found for ${body.capacity_date}`,
      },
    });
    return;
  }

  const updatedShipments = affected.map((s) => ({
    shipment_id: s.shipmentId,
    order_number: s.orderNumber,
    status: s.status,
    eta: s.eta ? s.eta.toISOString() : null,
  }));

  const deliveries = await outboxService.deliverNow(outboxMessages);
  const ctSent = deliveries.find((d) => d.target === 'controltower')?.delivered === true;

  res.json({
    meta: createMeta('capacity_shortage_ended'),
    data: {
      capacity_date: body.capacity_date,
      affected_shipments: updatedShipments,
      control_tower_notified: ctSent,
      warning: ctSent
        ? null
        : 'Shortage ended. Control tower is not reachable right now, it will be retried automatically.',
    },
  });
}));
