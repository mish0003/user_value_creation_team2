import { Router } from 'express';
import { z } from 'zod';
import { shipmentService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { isValidOrderNumber } from '../lib/orderNumber.js';
import type { ShipmentSummary } from '../types/index.js';

export const shipmentsRouter = Router();

const shipmentQuerySchema = z.object({
  order_number: z
    .string()
    .refine(isValidOrderNumber, 'order_number must match ORD-YYYY-NNNNNN')
    .optional(),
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

// GET /api/shipments?order_number=ORD-2026-000123
shipmentsRouter.get('/', asyncHandler(async (req, res) => {
  const query = shipmentQuerySchema.parse(req.query);
  const shipments = await shipmentService.getShipments(query.order_number);

  res.json({
    meta: createMeta('shipment_list'),
    data: { shipments: shipments.map(toShipmentSummary) },
  });
}));
