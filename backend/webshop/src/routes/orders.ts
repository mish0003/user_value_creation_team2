import { Router } from 'express';
import { z } from 'zod';
import { orderService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { isValidOrderNumber } from '../lib/orderNumber.js';
import type { OrderSummary } from '../types/index.js';

export const ordersRouter = Router();

// order_number is optional. When it is given, it must follow the order number rule.
const orderQuerySchema = z.object({
  order_number: z
    .string()
    .refine(isValidOrderNumber, 'order_number must look like ORD-2026-000123')
    .optional(),
});

// Turns a database row into the JSON fields from contracts.md (snake_case, ISO dates)
function toOrderSummary(order: {
  orderNumber: string;
  customerType: string;
  recipientName: string;
  city: string;
  requiredDeliveryDate: string;
  promisedDeliveryDate: string;
  createdAt: Date;
  items: { lineNumber: number; sku: string; quantity: number; unitPriceCents: number }[];
}): OrderSummary {
  return {
    order_number: order.orderNumber,
    customer_type: order.customerType,
    recipient_name: order.recipientName,
    city: order.city,
    required_delivery_date: order.requiredDeliveryDate,
    promised_delivery_date: order.promisedDeliveryDate,
    created_at: order.createdAt.toISOString(),
    lines: order.items.map((item) => ({
      line_number: item.lineNumber,
      sku: item.sku,
      quantity: item.quantity,
      unit_price_cents: item.unitPriceCents,
    })),
  };
}

// GET /api/orders?order_number=ORD-2026-000123 – orders placed in the web shop
ordersRouter.get('/', asyncHandler(async (req, res) => {
  // parse() throws a ZodError for a wrong order_number; the error handler turns it into a 400
  const query = orderQuerySchema.parse(req.query);

  const orders = await orderService.getOrders(query.order_number);

  res.json({
    meta: createMeta('order_list'),
    data: { orders: orders.map(toOrderSummary) },
  });
}));
