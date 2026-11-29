import { Router } from 'express';
import { z } from 'zod';
import { shipmentService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { isValidOrderNumber } from '../lib/orderNumber.js';

export const bookingsRouter = Router();

const addressSchema = z.object({
  recipient_name: z.string().min(1),
  street: z.string().min(1),
  house_number: z.string().min(1),
  postal_code: z.string().min(1),
  city: z.string().min(1),
  country: z.string().min(1),
});

const createBookingSchema = z.object({
  data: z.object({
    order_number: z.string().refine(isValidOrderNumber, 'order_number must match ORD-YYYY-NNNNNN'),
    product_type: z.string().min(1),
    size: z.string().min(1),
    weight_kg: z.number().positive(),
    pickup_address: addressSchema,
    delivery_address: addressSchema,
  }),
});

// POST /api/bookings - called by Printing when an order is ready to ship (contracts.md 5.3)
bookingsRouter.post('/', asyncHandler(async (req, res) => {
  const { data } = createBookingSchema.parse(req.body);

  const shipment = await shipmentService.createBooking({
    orderNumber: data.order_number,
    productType: data.product_type,
    size: data.size,
    weightKg: data.weight_kg,
    pickupAddress: data.pickup_address,
    deliveryAddress: data.delivery_address,
  });

  res.status(201).json({
    meta: createMeta('booking_created'),
    data: {
      shipment_id: shipment.shipmentId,
      status: shipment.status,
    },
  });
}));
