import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { ConflictError } from '../middleware/errorHandling.js';
import type { FailedDeliveryReason, ShipmentLeg, ShipmentStatus } from '../types/index.js';

export interface CreateBookingInput {
  orderNumber: string;
  leg?: ShipmentLeg;
  productType: string;
  size: string;
  weightKg: number;
  pickupAddress: object;
  deliveryAddress: object;
}

export interface UpdateStatusInput {
  status: Exclude<ShipmentStatus, 'booked'>;
  eta?: Date;
  timestamp?: Date;
  reason?: FailedDeliveryReason;
  nextAttemptDate?: string;
}

export class ShipmentService {
  async getShipments(orderNumber?: string, leg?: ShipmentLeg, status?: ShipmentStatus) {
    const where: { orderNumber?: string; leg?: string; status?: string } = {};
    if (orderNumber) where.orderNumber = orderNumber;
    if (leg) where.leg = leg;
    if (status) where.status = status;

    return prisma.shipment.findMany({
      where: Object.keys(where).length > 0 ? where : undefined,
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
    const capacityDate = new Date().toISOString().slice(0, 10);

    await prisma.dailyCapacity.upsert({
      where: { capacityDate },
      update: { usedSlots: { increment: 1 } },
      create: { capacityDate, maxSlots: 20, usedSlots: 1 },
    });

    return prisma.shipment.create({
      data: {
        shipmentId,
        orderNumber: input.orderNumber,
        leg: input.leg ?? 'print_to_customer',
        productType: input.productType,
        size: input.size,
        weightKg: input.weightKg,
        status: 'booked',
        pickupAddress: JSON.stringify(input.pickupAddress),
        deliveryAddress: JSON.stringify(input.deliveryAddress),
        eta,
        capacityDate,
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

    if (existing.status === 'delivered') {
      throw new ConflictError('Delivered shipments cannot change status');
    }

    const now = new Date();
    const eventTime = input.timestamp ?? now;
    const eventType = input.status === 'failed_delivery' ? 'delivery_failed' : input.status;

    return prisma.shipment.update({
      where: { shipmentId },
      data: {
        status: input.status,
        deliveredAt: input.status === 'delivered' ? eventTime : existing.deliveredAt,
        eta:
          input.eta ??
          (input.status === 'in_transit'
            ? eventTime
            : existing.eta ?? new Date(now.getTime() + 24 * 60 * 60 * 1000)),
        logs: {
          create: {
            messageId: randomUUID(),
            eventType,
            reason: input.status === 'unknown' ? 'package_lost' : (input.reason ?? null),
            nextAttemptDate: input.nextAttemptDate ?? null,
            resolved: input.status !== 'failed_delivery' && input.status !== 'unknown',
            createdAt: eventTime,
          },
        },
      },
    });
  }

  async updateEta(shipmentId: string, eta: Date) {
    const existing = await prisma.shipment.findUnique({ where: { shipmentId } });
    if (!existing) return null;

    if (existing.status !== 'in_transit') {
      throw new ConflictError('ETA can only be updated while the shipment is in transit');
    }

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

  async getActiveShortages() {
    const openLogs = await prisma.shipmentLog.findMany({
      where: { eventType: 'capacity_shortage', resolved: false },
      include: { shipment: true },
      orderBy: { createdAt: 'desc' },
    });

    const byDate = new Map<
      string,
      {
        capacity_date: string;
        reason: string;
        affected_shipments: { shipment_id: string; order_number: string; status: string }[];
      }
    >();

    for (const log of openLogs) {
      const date = log.nextAttemptDate ?? log.shipment.capacityDate ?? 'unknown';
      const existing = byDate.get(date);
      const entry = {
        shipment_id: log.shipment.shipmentId,
        order_number: log.shipment.orderNumber,
        status: log.shipment.status,
      };

      if (!existing) {
        byDate.set(date, {
          capacity_date: date,
          reason: log.reason ?? 'Vans available, no drivers',
          affected_shipments: [entry],
        });
      } else if (!existing.affected_shipments.some((s) => s.shipment_id === entry.shipment_id)) {
        existing.affected_shipments.push(entry);
      }
    }

    return Array.from(byDate.values());
  }

  async reportCapacityShortage(capacityDate: string, reason: string, shipmentIds?: string[]) {
    const activeLogs = await prisma.shipmentLog.findMany({
      where: {
        eventType: 'capacity_shortage',
        resolved: false,
        OR: [
          { nextAttemptDate: capacityDate },
          { nextAttemptDate: null, shipment: { capacityDate } },
        ],
      },
    });

    if (activeLogs.length > 0) {
      throw new ConflictError(`A capacity shortage is already active for ${capacityDate}`);
    }

    const affected = await prisma.shipment.findMany({
      where: shipmentIds
        ? {
            shipmentId: { in: shipmentIds },
            status: { not: 'delivered' },
          }
        : {
            capacityDate,
            status: { not: 'delivered' },
          },
      orderBy: { id: 'asc' },
    });

    if (affected.length === 0) {
      return [];
    }

    for (const shipment of affected) {
      await prisma.shipmentLog.create({
        data: {
          shipmentId: shipment.id,
          messageId: randomUUID(),
          eventType: 'capacity_shortage',
          reason,
          nextAttemptDate: capacityDate,
          resolved: false,
        },
      });
    }

    return affected;
  }

  async endCapacityShortage(capacityDate: string, newEta?: Date) {
    const openLogs = await prisma.shipmentLog.findMany({
      where: {
        eventType: 'capacity_shortage',
        resolved: false,
        OR: [
          { nextAttemptDate: capacityDate },
          { nextAttemptDate: null, shipment: { capacityDate } },
        ],
      },
      include: { shipment: true },
    });

    if (openLogs.length === 0) {
      return [];
    }

    await prisma.shipmentLog.updateMany({
      where: { id: { in: openLogs.map((log) => log.id) } },
      data: { resolved: true },
    });

    const uniqueShipments = new Map(openLogs.map((log) => [log.shipment.id, log.shipment]));
    const affected = Array.from(uniqueShipments.values());
    const updatedShipments = [];

    for (const shipment of affected) {
      const baseTime = shipment.eta ? shipment.eta.getTime() : Date.now();
      const updatedEta = newEta ?? new Date(baseTime + 24 * 60 * 60 * 1000);

      const updated = await prisma.shipment.update({
        where: { id: shipment.id },
        data: {
          eta: updatedEta,
          logs: {
            create: {
              messageId: randomUUID(),
              eventType: 'capacity_shortage_ended',
              resolved: true,
            },
          },
        },
      });
      updatedShipments.push(updated);
    }

    return updatedShipments;
  }
}
