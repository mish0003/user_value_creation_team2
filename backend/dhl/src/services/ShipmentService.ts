import { randomUUID } from 'node:crypto';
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
  eta?: Date;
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

  async getShipmentById(shipmentId: string) {
    return prisma.shipment.findUnique({
      where: { shipmentId },
      include: {
        logs: { orderBy: { createdAt: 'desc' } },
      },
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
        logs: {
          create: {
            messageId: randomUUID(),
            eventType: 'booked',
          },
        },
      },
    });
  }

  async updateStatus(shipmentId: string, input: UpdateStatusInput) {
    const existing = await prisma.shipment.findUnique({ where: { shipmentId } });
    if (!existing) return null;

    const now = new Date();
    const eventType = input.status === 'failed_delivery' ? 'delivery_failed' : input.status;

    return prisma.shipment.update({
      where: { shipmentId },
      data: {
        status: input.status,
        deliveredAt: input.status === 'delivered' ? now : existing.deliveredAt,
        eta: input.eta ?? existing.eta ?? new Date(now.getTime() + 24 * 60 * 60 * 1000),
        logs: {
          create: {
            messageId: randomUUID(),
            eventType,
            reason: input.reason ?? null,
            nextAttemptDate: input.nextAttemptDate ?? null,
            resolved: input.status !== 'failed_delivery',
          },
        },
      },
    });
  }

  async updateEta(shipmentId: string, eta: Date) {
    const existing = await prisma.shipment.findUnique({ where: { shipmentId } });
    if (!existing) return null;

    return prisma.shipment.update({
      where: { shipmentId },
      data: {
        eta,
        logs: {
          create: {
            messageId: randomUUID(),
            eventType: 'eta_updated',
          },
        },
      },
    });
  }
}
