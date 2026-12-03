import { Router } from 'express';
import { z } from 'zod';
import { orderService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { currentCustomer, requireLogin } from '../middleware/auth.js';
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

// The order form (T16): one product, a quantity and the delivery address
const text = z.string().trim().min(1, 'is required');
const placeOrderSchema = z.object({
  sku: text,
  quantity: z.number().int('must be a whole number').min(1, 'must be at least 1').max(1000, 'must be at most 1000'),
  delivery_address: z.object({
    recipient_name: text,
    street: text,
    house_number: text,
    postal_code: text,
    city: text,
    country: z.string().trim().length(2, 'must be a 2-letter country code like NL').toUpperCase(),
  }),
  // Optional; empty means the promised delivery date
  required_delivery_date: z
    .union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date like 2026-12-04')])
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

// POST /api/orders – place an order (T16). Our own endpoint for our own page (contracts.md, section 5).
// Only for logged-in customers (US-WS-02); without a valid login the answer is 401 UNAUTHORIZED.
// 201: the order is stored. data.messages says whether printing and the control tower got their message;
// a message that did not get through is resent automatically.
ordersRouter.post('/', requireLogin, asyncHandler(async (req, res) => {
  const input = placeOrderSchema.parse(req.body);

  const result = await orderService.placeOrder(input, currentCustomer(res));

  res.status(201).json({
    meta: createMeta('order_placed'),
    data: {
      order: toOrderSummary(result.order),
      messages: result.deliveries,
    },
  });
}));
