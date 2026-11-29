import { Router } from 'express';
import { z } from 'zod';
import { shipmentService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { isValidOrderNumber } from '../lib/orderNumber.js';
import { sendControlTowerEvent } from '../lib/controlTower.js';
import { FAILED_DELIVERY_REASONS, type ShipmentSummary } from '../types/index.js';

export const shipmentsRouter = Router();

const shipmentQuerySchema = z.object({
  order_number: z
    .string()
    .refine(isValidOrderNumber, 'order_number must match ORD-YYYY-NNNNNN')
    .optional(),
});

const updateStatusSchema = z
  .object({
    status: z.enum(['picked_up', 'in_transit', 'delivered', 'failed_delivery']),
    reason: z.enum(FAILED_DELIVERY_REASONS).optional(),
    next_attempt_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional(),
  })
  .refine((body) => body.status !== 'failed_delivery' || Boolean(body.reason), {
    message: 'reason is required when status is failed_delivery',
    path: ['reason'],
  });

function toShipmentSummary(row: {
  shipmentId: string;
  orderNumber: string;
  status: string;
  eta: Date | null;
  updatedAt: Date;
}): ShipmentSummary {
  return {
    shipment_id: row.shipmentId,
    order_number: row.orderNumber,
    status: row.status,
    eta: row.eta ? row.eta.toISOString() : null,
    updated_at: row.updatedAt.toISOString(),
  };
}

function defaultNextAttemptDate(): string {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return tomorrow.toISOString().slice(0, 10);
}

// GET /api/shipments?order_number=ORD-2026-000123
shipmentsRouter.get('/', asyncHandler(async (req, res) => {
  const query = shipmentQuerySchema.parse(req.query);
  const shipments = await shipmentService.getShipments(query.order_number);

  res.json({
    meta: createMeta('shipment_list'),
    data: { shipments: shipments.map(toShipmentSummary) },
  });
}));

// POST /api/shipments/:shipmentId/status - triggered by the DHL UI buttons (T19)
shipmentsRouter.post('/:shipmentId/status', asyncHandler(async (req, res) => {
  const body = updateStatusSchema.parse(req.body);
  const shipment = await shipmentService.updateStatus(String(req.params.shipmentId), {
    status: body.status,
    reason: body.reason,
    nextAttemptDate: body.next_attempt_date,
  });

  if (!shipment) {
    res.status(404).json({
      meta: createMeta('error'),
      error: { code: 'NOT_FOUND', message: 'Shipment not found' },
    });
    return;
  }

  let eventType: string = body.status;
  let eventData: Record<string, unknown> = {
    order_number: shipment.orderNumber,
    shipment_id: shipment.shipmentId,
  };

  if (body.status === 'in_transit') {
    eventData.eta = (shipment.eta ?? new Date()).toISOString();
  } else if (body.status === 'delivered') {
    eventData.delivered_at = (shipment.deliveredAt ?? new Date()).toISOString();
  } else if (body.status === 'failed_delivery') {
    eventType = 'delivery_failed';
    eventData.reason = body.reason;
    eventData.next_attempt_date = body.next_attempt_date || defaultNextAttemptDate();
  }

  const ctResult = await sendControlTowerEvent(eventType, eventData);

  res.json({
    meta: createMeta('shipment_updated'),
    data: {
      shipment: toShipmentSummary(shipment),
      control_tower_notified: ctResult.sent,
      warning: ctResult.sent ? null : `Status updated, but control tower was not reached: ${ctResult.error}`,
    },
  });
}));
