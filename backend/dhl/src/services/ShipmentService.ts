import { prisma } from '../lib/prisma.js';
import type { FailedDeliveryReason, ShipmentStatus } from '../types/index.js';

export interface CreateBookingInput {
  orderNumber: string;
  productType: string;
  size: string;
  weightKg: number;
  pickupAddress: object;
  deliveryAddress: object;
}

export interface UpdateStatusInput {
  status: Exclude<ShipmentStatus, 'booked'>;
  reason?: FailedDeliveryReason;
  nextAttemptDate?: string;
}

export class ShipmentService {
  async getShipments(orderNumber?: string) {
    return prisma.shipment.findMany({
      where: orderNumber ? { orderNumber } : undefined,
      orderBy: { id: 'asc' },
    });
  }

  async createBooking(input: CreateBookingInput) {
    const count = await prisma.shipment.count();
    const shipmentId = `SHP-${String(count + 301).padStart(6, '0')}`;
    const eta = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);

    return prisma.shipment.create({
      data: {
        shipmentId,
        orderNumber: input.orderNumber,
        productType: input.productType,
        size: input.size,
        weightKg: input.weightKg,
        status: 'booked',
        pickupAddress: JSON.stringify(input.pickupAddress),
        deliveryAddress: JSON.stringify(input.deliveryAddress),
        eta,
      },
    });
  }

  async updateStatus(shipmentId: string, input: UpdateStatusInput) {
    const existing = await prisma.shipment.findUnique({ where: { shipmentId } });
    if (!existing) return null;

    const now = new Date();
    return prisma.shipment.update({
      where: { shipmentId },
      data: {
        status: input.status,
        deliveredAt: input.status === 'delivered' ? now : existing.deliveredAt,
        eta: existing.eta ?? new Date(now.getTime() + 24 * 60 * 60 * 1000),
      },
    });
  }
}
