import { Router } from 'express';
import { z } from 'zod';
import { shipmentService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { sendControlTowerEvent } from '../lib/controlTower.js';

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

  const affected = await shipmentService.reportCapacityShortage(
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

  const affectedOrderNumbers = [...new Set(affected.map((s) => s.orderNumber))];
  const affectedShipmentIds = affected.map((s) => s.shipmentId);

  const ctResult = await sendControlTowerEvent('capacity_shortage', {
    capacity_date: body.capacity_date,
    reason,
    affected_order_numbers: affectedOrderNumbers,
    affected_shipment_ids: affectedShipmentIds,
  });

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
      control_tower_notified: ctResult.sent,
      warning: ctResult.sent
        ? null
        : `Shortage recorded, but control tower was not reached: ${ctResult.error}`,
    },
  });
}));

// POST /api/capacity/shortage/end - end an active capacity shortage (US-LSP-18)
capacityRouter.post('/shortage/end', asyncHandler(async (req, res) => {
  const body = endShortageSchema.parse(req.body);
  const newEta = body.new_eta ? new Date(body.new_eta) : undefined;
  const affected = await shipmentService.endCapacityShortage(body.capacity_date, newEta);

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

  const affectedOrderNumbers = [...new Set(affected.map((s) => s.orderNumber))];
  const affectedShipmentIds = affected.map((s) => s.shipmentId);
  const updatedShipments = affected.map((s) => ({
    shipment_id: s.shipmentId,
    order_number: s.orderNumber,
    status: s.status,
    eta: s.eta ? s.eta.toISOString() : null,
  }));

  const ctResult = await sendControlTowerEvent('capacity_shortage_ended', {
    capacity_date: body.capacity_date,
    affected_order_numbers: affectedOrderNumbers,
    affected_shipment_ids: affectedShipmentIds,
    updated_etas: updatedShipments.map((s) => ({
      shipment_id: s.shipment_id,
      order_number: s.order_number,
      eta: s.eta,
    })),
  });

  res.json({
    meta: createMeta('capacity_shortage_ended'),
    data: {
      capacity_date: body.capacity_date,
      affected_shipments: updatedShipments,
      control_tower_notified: ctResult.sent,
      warning: ctResult.sent
        ? null
        : `Shortage ended, but control tower was not reached: ${ctResult.error}`,
    },
  });
}));
