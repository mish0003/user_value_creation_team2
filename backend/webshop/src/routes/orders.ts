import { Router } from 'express';
import { z } from 'zod';
import { orderService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { currentCustomer, requireLogin } from '../middleware/auth.js';
import { createMeta } from '../lib/messages.js';
import { isValidOrderNumber } from '../lib/orderNumber.js';
import { isPhotoFileName, MAX_TEXT_LENGTH } from '../lib/photos.js';
import { isPhoneNumber } from '../lib/phone.js';
import { AppError } from '../lib/errors.js';
import type { OrderTracking, PreparedOrder } from '../services/OrderService.js';
import type { OrderSummary, OrderTrackingSummary } from '../types/index.js';

export const ordersRouter = Router();

// order_number is optional. When it is given, it must follow the order number rule.
const orderQuerySchema = z.object({
  order_number: z
    .string()
    .refine(isValidOrderNumber, 'order_number must look like ORD-2026-000123')
    .optional(),
});

// The order page (US-WS-04): one or more products, each with its own quantity, and the delivery address.
// There is no maximum quantity (US-WS-06); the warehouse decides whether there is enough stock.
const text = z.string().trim().min(1, 'is required');
const placeOrderSchema = z.object({
  lines: z
    .array(z.object({
      sku: text,
      quantity: z.number().int('must be a whole number').min(1, 'must be at least 1'),
      // US-WS-05: a photo from POST /api/uploads and/or a text; both optional
      photo_file: z.string().refine(isPhotoFileName, 'is not an uploaded photo').nullish(),
      text: z.string().max(MAX_TEXT_LENGTH, `can have at most ${MAX_TEXT_LENGTH} characters`).nullish(),
    }), { required_error: 'Add at least one product' })
    .min(1, 'Add at least one product')
    .max(50, 'An order can have at most 50 lines'),
  delivery_address: z.object({
    recipient_name: text,
    street: text,
    house_number: text,
    postal_code: text,
    city: text,
    country: z.string().trim().length(2, 'must be a 2-letter country code like NL').toUpperCase(),
  }),
  phone: z
    .string({ required_error: 'Please enter a phone number.' })
    .trim()
    .refine(isPhoneNumber, 'Please enter a valid phone number, for example +31 6 12345678.'),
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
  items: { lineNumber: number; sku: string; quantity: number; unitPriceCents: number; photoPath: string | null; personalisationText: string | null }[];
}, tracking?: OrderTracking): OrderSummary {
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
      photo_file: item.photoPath,
      text: item.personalisationText,
    })),
    ...(tracking ? { tracking: toTrackingSummary(tracking) } : {}),
  };
}

function toTrackingSummary({ available, tracking }: OrderTracking): OrderTrackingSummary {
  return {
    available,
    status: tracking?.status ?? null,
    open_exceptions: tracking?.open_exceptions ?? [],
    promised_delivery_date: tracking?.promised_delivery_date ?? null,
    last_update_at: tracking?.last_update_at ?? null,
  };
}

// The order summary the customer checks before confirming (US-WS-07, US-WS-08)
function toReview(order: PreparedOrder, deliveryAddress: unknown, phone: string) {
  const lines = order.lines.map((line) => ({
    line_number: line.line_number,
    sku: line.sku,
    name: line.product.name,
    size: line.product.size,
    colour: line.product.colour,
    quantity: line.quantity,
    unit_price_cents: line.product.unit_price_cents,
    line_total_cents: line.quantity * line.product.unit_price_cents,
    photo_file: line.photoFile,
    text: line.text,
  }));
  return {
    customer_type: order.customerType,
    lines,
    total_cents: lines.reduce((total, line) => total + line.line_total_cents, 0),
    delivery_address: deliveryAddress,
    phone,
    promised_delivery_date: order.promisedDeliveryDate,
    required_delivery_date: order.requiredDeliveryDate,
  };
}

// GET /api/orders/delivery-dates – the promised delivery date for an order placed today (US-WS-07).
// The order page uses it as the earliest date in the date picker.
ordersRouter.get('/delivery-dates', (_req, res) => {
  const dates = orderService.getDeliveryDates();
  res.json({
    meta: createMeta('delivery_dates'),
    data: {
      promised_delivery_date: dates.promisedDeliveryDate,
      earliest_required_delivery_date: dates.earliestRequiredDeliveryDate,
    },
  });
});

// POST /api/orders/review – checks the order and the stock without reserving anything (US-WS-07, US-WS-08).
// 200: the summary to show before "Confirm order", with both delivery dates.
// 409 INSUFFICIENT_STOCK: not enough stock; error.details lists { sku, requested, available } per product.
ordersRouter.post('/review', requireLogin, asyncHandler(async (req, res) => {
  const input = placeOrderSchema.parse(req.body);
  const prepared = await orderService.reviewOrder(input, currentCustomer(res));
  res.json({ meta: createMeta('order_review'), data: toReview(prepared, input.delivery_address, input.phone) });
}));

// GET /api/orders?order_number=ORD-2026-000123 – "My orders" (US-WS-10).
// Only the orders of the logged-in customer, newest first, each with its status from the control tower.
ordersRouter.get('/', requireLogin, asyncHandler(async (req, res) => {
  // parse() throws a ZodError for a wrong order_number; the error handler turns it into a 400
  const query = orderQuerySchema.parse(req.query);

  const orders = await orderService.getCustomerOrders(currentCustomer(res), query.order_number);
  const tracking = await orderService.getTracking(orders.map((order) => order.orderNumber));

  res.json({
    meta: createMeta('order_list'),
    data: { orders: orders.map((order) => toOrderSummary(order, tracking.get(order.orderNumber))) },
  });
}));

// GET /api/orders/ORD-2026-000123 – one order of the logged-in customer, with its lines, both delivery dates,
// the delivery address and its status (US-WS-10). Another customer's order answers 404, like an unknown one.
ordersRouter.get('/:orderNumber', requireLogin, asyncHandler(async (req, res) => {
  const orderNumber = String(req.params.orderNumber);
  if (!isValidOrderNumber(orderNumber)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'The order number must look like ORD-2026-000123', [
      { field: 'order_number', message: 'must look like ORD-2026-000123' },
    ]);
  }
  const [order] = await orderService.getCustomerOrders(currentCustomer(res), orderNumber);
  if (!order) {
    throw new AppError(404, 'NOT_FOUND', 'Order not found');
  }
  const tracking = await orderService.getTracking([orderNumber]);
  res.json({
    meta: createMeta('order'),
    data: {
      order: {
        ...toOrderSummary(order, tracking.get(orderNumber)),
        delivery_address: {
          recipient_name: order.recipientName, street: order.street, house_number: order.houseNumber,
          postal_code: order.postalCode, city: order.city, country: order.country,
        },
      },
    },
  });
}));

// POST /api/orders – place an order. Our own endpoint for our own page (contracts.md, section 5).
// Only for logged-in customers (US-WS-02); without a valid login the answer is 401.
// 201: the order is stored. data.messages says whether printing and the control tower got their message;
// a message that did not get through is resent automatically.
// 409 INSUFFICIENT_STOCK "No longer available": someone else bought the stock in the meantime (US-WS-09).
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
