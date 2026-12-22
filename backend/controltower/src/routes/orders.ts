import {DhlRefreshService,DhlRefreshError} from '../services/DhlRefreshService.js';
import { Router } from 'express';
import { z } from 'zod';
import type { Order } from '../generated/prisma/client.js';
import { orderService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import type { OrderSummary } from '../types/index.js';

export const ordersRouter = Router();

function toOrderSummary(order: Order & {eta?:string|null;deliveredAt?:string|null}): OrderSummary {
  const exceptions: unknown = JSON.parse(order.openExceptions);
  if (!Array.isArray(exceptions)
    || !exceptions.every((exception) => typeof exception === 'string')) {
    throw new Error('Stored order has an invalid exception list');
  }

  return {
    order_number: order.orderNumber,
    customer_type: order.customerType,
    status: order.status,
    open_exceptions: exceptions.filter(type => type !== 'return'),
    promised_delivery_date: order.promisedDeliveryDate,
    last_update_at: order.lastUpdateAt.toISOString(),
    responsible_partner: order.responsiblePartner,
    eta: order.eta ?? null, delivered_at: order.deliveredAt ?? null,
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

// A separate read-only archive keeps the operational /orders contract unchanged.
ordersRouter.get('/history', asyncHandler(async (req, res) => {
  const { query, offset, limit } = z.object({
    query: z.string().trim().max(40).transform(value => value.toUpperCase()).default(''),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  }).parse(req.query);
  const orders = await orderService.getCompletedOrders(query, offset, limit);
  res.json({ meta: createMeta('completed_order_list'), data: {
    orders: orders.slice(0, limit).map(toOrderSummary), offset, limit, has_more: orders.length > limit,
  } });
}));

// Existing contract endpoint for GetOrderStatus(orderId), including completed orders.
ordersRouter.get('/:orderNumber', asyncHandler(async (req, res) => {
  const orderNumber = z.string().regex(/^ORD-\d{4}-\d{6}$/, 'must look like ORD-2026-000123').parse(req.params.orderNumber);
  const result = await orderService.getOrderStatus(orderNumber);
  if (!result) {
    res.status(404).json({ meta: createMeta('error'), error: { code: 'NOT_FOUND', message: 'Order not found', details: [] } });
    return;
  }
  res.json({
    meta: createMeta('order_status'),
    data: { ...toOrderSummary(result.order), last_event: result.lastEvent, eta: result.eta, delivered_at: result.deliveredAt ?? null, contact:result.contact ?? null },
  });
}));

ordersRouter.post('/:orderNumber/refresh-dhl',asyncHandler(async(req,res)=>{
 const number=z.string().regex(/^ORD-\d{4}-\d{6}$/).parse(req.params.orderNumber);
 try{const result=await new DhlRefreshService().refresh(number);res.json({meta:createMeta('shipment_verified'),data:result?{...toOrderSummary(result.order),last_event:result.lastEvent,eta:result.eta}:null});}
 catch(error){if(error instanceof DhlRefreshError){res.status(error.status).json({meta:createMeta('error'),error:{code:error.status===404?'NOT_FOUND':error.status===409?'CONFLICT':'UPSTREAM_UNAVAILABLE',message:error.message,details:[]}});return;}throw error;}
}));
