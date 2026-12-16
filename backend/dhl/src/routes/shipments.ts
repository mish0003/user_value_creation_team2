import { Router } from 'express';
import { z } from 'zod';
import { shipmentService, outboxService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { isValidReferenceNumber } from '../lib/orderNumber.js';
import {
  FAILED_DELIVERY_REASONS,
  SHIPMENT_LEGS,
  SHIPMENT_STATUSES,
  type Address,
  type ShipmentDetail,
  type ShipmentSummary,
} from '../types/index.js';

export const shipmentsRouter = Router();

const shipmentQuerySchema = z.object({
  order_number: z
    .string()
    .refine(isValidReferenceNumber, 'order_number must match ORD-YYYY-NNNNNN or PO-YYYY-NNNNNN')
    .optional(),
  leg: z.enum(SHIPMENT_LEGS).optional(),
  status: z.enum(SHIPMENT_STATUSES).optional(),
});

const updateStatusSchema = z
  .object({
    status: z.enum(['picked_up', 'in_transit', 'delivered', 'failed_delivery', 'unknown']),
    eta: z.string().datetime({ offset: true, message: 'Use an ISO 8601 timestamp' }).optional(),
    timestamp: z.string().datetime({ offset: true, message: 'Use an ISO 8601 timestamp' }).optional(),
    reason: z.enum(FAILED_DELIVERY_REASONS).optional(),
    next_attempt_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional(),
  })
  .refine((body) => body.status !== 'failed_delivery' || Boolean(body.reason), {
    message: 'reason is required when status is failed_delivery',
    path: ['reason'],
  });

const updateEtaSchema = z.object({
  eta: z.string().datetime({ offset: true, message: 'Use an ISO 8601 timestamp' }),
});

function toShipmentSummary(row: {
  shipmentId: string;
  orderNumber: string;
  leg: string;
  status: string;
  eta: Date | null;
  updatedAt: Date;
}): ShipmentSummary {
  return {
    shipment_id: row.shipmentId,
    order_number: row.orderNumber,
    leg: row.leg,
    status: row.status,
    eta: row.eta ? row.eta.toISOString() : null,
    updated_at: row.updatedAt.toISOString(),
  };
}

function toShipmentDetail(row: {
  shipmentId: string;
  orderNumber: string;
  leg: string;
  productType: string;
  size: string;
  weightKg: number;
  status: string;
  pickupAddress: string;
  deliveryAddress: string;
  eta: Date | null;
  deliveredAt: Date | null;
  capacityDate: string | null;
  updatedAt: Date;
  logs: {
    eventType: string;
    reason: string | null;
    nextAttemptDate: string | null;
    resolved: boolean;
    createdAt: Date;
  }[];
}): ShipmentDetail {
  return {
    ...toShipmentSummary(row),
    leg: row.leg,
    product_type: row.productType,
    size: row.size,
    weight_kg: row.weightKg,
    pickup_address: JSON.parse(row.pickupAddress) as Address,
    delivery_address: JSON.parse(row.deliveryAddress) as Address,
    delivered_at: row.deliveredAt ? row.deliveredAt.toISOString() : null,
    capacity_date: row.capacityDate,
    logs: row.logs.map((log) => ({
      event_type: log.eventType,
      reason: log.reason,
      next_attempt_date: log.nextAttemptDate,
      resolved: log.resolved,
      created_at: log.createdAt.toISOString(),
    })),
  };
}

function defaultNextAttemptDate(): string {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return tomorrow.toISOString().slice(0, 10);
}

// GET /api/shipments?order_number=ORD-2026-000123&leg=print_to_customer&status=in_transit
shipmentsRouter.get('/', asyncHandler(async (req, res) => {
  const query = shipmentQuerySchema.parse(req.query);
  const shipments = await shipmentService.getShipments(
    query.order_number,
    query.leg,
    query.status,
  );

  res.json({
    meta: createMeta('shipment_list'),
    data: { shipments: shipments.map(toShipmentSummary) },
  });
}));

// GET /api/shipments/:shipmentId - full shipment details and event history (US-LSP-04)
shipmentsRouter.get('/:shipmentId', asyncHandler(async (req, res) => {
  const shipment = await shipmentService.getShipmentById(String(req.params.shipmentId));

  if (!shipment) {
    res.status(404).json({
      meta: createMeta('error'),
      error: { code: 'NOT_FOUND', message: 'Shipment not found' },
    });
    return;
  }

  res.json({
    meta: createMeta('shipment_detail'),
    data: { shipment: toShipmentDetail(shipment) },
  });
}));

// POST /api/shipments/:shipmentId/status - triggered by the DHL UI buttons (T19)
shipmentsRouter.post('/:shipmentId/status', asyncHandler(async (req, res) => {
  const body = updateStatusSchema.parse(req.body);
  const result = await shipmentService.updateStatus(String(req.params.shipmentId), {
    status: body.status,
    eta: body.eta ? new Date(body.eta) : undefined,
    timestamp: body.timestamp ? new Date(body.timestamp) : undefined,
    reason: body.reason,
    nextAttemptDate: body.next_attempt_date,
  });

  if (!result) {
    res.status(404).json({
      meta: createMeta('error'),
      error: { code: 'NOT_FOUND', message: 'Shipment not found' },
    });
    return;
  }

  const { shipment, outboxMessages } = result;
  const deliveries = await outboxService.deliverNow(outboxMessages);

  const ctDelivery = deliveries.find((d) => d.target === 'controltower');
  const ctSent = ctDelivery?.delivered === true;
  const warnings: string[] = [];
  if (!ctSent) {
    warnings.push('Control tower is not reachable right now, it will be retried automatically');
  }

  const shouldNotifyPrinting = shipment.leg === 'warehouse_to_printing' && body.status === 'delivered';
  const printingDelivery = deliveries.find((d) => d.target === 'printing');
  const printingNotified = shouldNotifyPrinting ? printingDelivery?.delivered === true : false;
  if (shouldNotifyPrinting && !printingNotified) {
    warnings.push('Printing is not reachable right now, it will be retried automatically');
  }

  res.json({
    meta: createMeta('shipment_updated'),
    data: {
      shipment: toShipmentSummary(shipment),
      control_tower_notified: ctSent,
      printing_notified: printingNotified,
      warning: warnings.length > 0 ? `Status updated. ${warnings.join('; ')}.` : null,
    },
  });
}));

// PATCH /api/shipments/:shipmentId/eta - update expected delivery time (US-LSP-07)
shipmentsRouter.patch('/:shipmentId/eta', asyncHandler(async (req, res) => {
  const body = updateEtaSchema.parse(req.body);
  const newEta = new Date(body.eta);
  const result = await shipmentService.updateEta(String(req.params.shipmentId), newEta);

  if (!result) {
    res.status(404).json({
      meta: createMeta('error'),
      error: { code: 'NOT_FOUND', message: 'Shipment not found' },
    });
    return;
  }

  const { shipment, outboxMessages } = result;
  const deliveries = await outboxService.deliverNow(outboxMessages);
  const ctSent = deliveries.find((d) => d.target === 'controltower')?.delivered === true;

  res.json({
    meta: createMeta('shipment_eta_updated'),
    data: {
      shipment: toShipmentSummary(shipment),
      control_tower_notified: ctSent,
      warning: ctSent
        ? null
        : 'ETA updated. Control tower is not reachable right now, it will be retried automatically.',
    },
  });
}));
