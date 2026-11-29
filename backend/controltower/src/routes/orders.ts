import { Router } from 'express';
import type { Order } from '../generated/prisma/client.js';
import { orderService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import type { OrderSummary } from '../types/index.js';

export const ordersRouter = Router();

function toOrderSummary(order: Order): OrderSummary {
  const exceptions: unknown = JSON.parse(order.openExceptions);
  if (!Array.isArray(exceptions)
    || !exceptions.every((exception) => typeof exception === 'string')) {
    throw new Error('Stored order has an invalid exception list');
  }

  return {
    order_number: order.orderNumber,
    customer_type: order.customerType,
    status: order.status,
    open_exceptions: exceptions,
    promised_delivery_date: order.promisedDeliveryDate,
    last_update_at: order.lastUpdateAt.toISOString(),
    responsible_partner: order.responsiblePartner,
  };
}

// GET /api/orders — dashboard overview from contracts.md section 5.5.
ordersRouter.get('/', asyncHandler(async (_req, res) => {
  const orders = await orderService.getOrders();
  res.json({
    meta: createMeta('order_list'),
    data: { orders: orders.map(toOrderSummary) },
  });
}));
