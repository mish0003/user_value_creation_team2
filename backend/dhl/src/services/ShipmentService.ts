import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { ConflictError } from '../middleware/errorHandling.js';
import { outboxService, type OutboxRow } from './OutboxService.js';
import type { FailedDeliveryReason, ShipmentLeg, ShipmentStatus } from '../types/index.js';

function defaultNextAttemptDate(): string {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return tomorrow.toISOString().slice(0, 10);
}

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
    return prisma.$transaction(async (tx) => {
      const existing = await tx.shipment.findUnique({ where: { shipmentId } });
      if (!existing) return null;

      if (existing.status === 'delivered') {
        throw new ConflictError('Delivered shipments cannot change status');
      }

      if (input.status === 'stuck_in_customs' && existing.leg !== 'hk_to_warehouse') {
        throw new ConflictError('Stuck in customs is only allowed for Hong Kong to Warehouse shipments');
      }

      const now = new Date();
      const eventTime = input.timestamp ?? now;
      const logEventType = input.status === 'failed_delivery' ? 'delivery_failed' : input.status;

      const shipment = await tx.shipment.update({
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
              eventType: logEventType,
              reason:
                input.status === 'unknown'
                  ? 'package_lost'
                  : input.status === 'stuck_in_customs'
                    ? 'stuck_in_customs'
                    : (input.reason ?? null),
              nextAttemptDate: input.nextAttemptDate ?? null,
              resolved:
                input.status !== 'failed_delivery' &&
                input.status !== 'unknown' &&
                input.status !== 'stuck_in_customs',
              createdAt: eventTime,
            },
          },
        },
      });

      let ctEventType: string = input.status;
      const ctEventData: Record<string, unknown> = {
        order_number: shipment.orderNumber,
        shipment_id: shipment.shipmentId,
        leg: shipment.leg,
      };

      if (input.status === 'in_transit') {
        ctEventData.eta = (shipment.eta ?? now).toISOString();
      } else if (input.status === 'delivered') {
        ctEventData.delivered_at = (shipment.deliveredAt ?? now).toISOString();
      } else if (input.status === 'failed_delivery') {
        ctEventType = 'delivery_failed';
        ctEventData.reason = input.reason;
        ctEventData.next_attempt_date = input.nextAttemptDate || defaultNextAttemptDate();
      } else if (input.status === 'unknown') {
        ctEventType = 'shipment_unknown';
        ctEventData.reason = 'package_lost';
      } else if (input.status === 'stuck_in_customs') {
        ctEventType = 'stuck_in_customs';
        ctEventData.reason = 'stuck_in_customs';
      }

      const outboxMessages: OutboxRow[] = [];
      outboxMessages.push(await outboxService.save('controltower', ctEventType, ctEventData, tx));

      if (shipment.leg === 'warehouse_to_printing' && input.status === 'delivered') {
        outboxMessages.push(
          await outboxService.save('printing', 'blanks_ready', { order_number: shipment.orderNumber }, tx),
        );
      }

      return { shipment, outboxMessages };
    });
  }

  async updateEta(shipmentId: string, eta: Date) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.shipment.findUnique({ where: { shipmentId } });
      if (!existing) return null;

      if (existing.status !== 'in_transit') {
        throw new ConflictError('ETA can only be updated while the shipment is in transit');
      }

      const shipment = await tx.shipment.update({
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

      const ctMessage = await outboxService.save(
        'controltower',
        'in_transit',
        {
          order_number: shipment.orderNumber,
          shipment_id: shipment.shipmentId,
          leg: shipment.leg,
          eta: (shipment.eta ?? eta).toISOString(),
        },
        tx,
      );

      return { shipment, outboxMessages: [ctMessage] };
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
    return prisma.$transaction(async (tx) => {
      const activeLogs = await tx.shipmentLog.findMany({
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

      const affected = await tx.shipment.findMany({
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
        return { affected: [], outboxMessages: [] as OutboxRow[] };
      }

      for (const shipment of affected) {
        await tx.shipmentLog.create({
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

      const ctMessage = await outboxService.save(
        'controltower',
        'capacity_shortage',
        {
          capacity_date: capacityDate,
          reason,
          affected_order_numbers: [...new Set(affected.map((s) => s.orderNumber))],
          affected_shipment_ids: affected.map((s) => s.shipmentId),
        },
        tx,
      );

      return { affected, outboxMessages: [ctMessage] };
    });
  }

  async endCapacityShortage(capacityDate: string, newEta?: Date) {
    return prisma.$transaction(async (tx) => {
      const openLogs = await tx.shipmentLog.findMany({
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
        return { affected: [], outboxMessages: [] as OutboxRow[] };
      }

      await tx.shipmentLog.updateMany({
        where: { id: { in: openLogs.map((log) => log.id) } },
        data: { resolved: true },
      });

      const uniqueShipments = new Map(openLogs.map((log) => [log.shipment.id, log.shipment]));
      const affected = Array.from(uniqueShipments.values());
      const updatedShipments = [];

      for (const shipment of affected) {
        const baseTime = shipment.eta ? shipment.eta.getTime() : Date.now();
        const updatedEta = newEta ?? new Date(baseTime + 24 * 60 * 60 * 1000);

        const updated = await tx.shipment.update({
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

      const ctMessage = await outboxService.save(
        'controltower',
        'capacity_shortage_ended',
        {
          capacity_date: capacityDate,
          affected_order_numbers: [...new Set(updatedShipments.map((s) => s.orderNumber))],
          affected_shipment_ids: updatedShipments.map((s) => s.shipmentId),
          updated_etas: updatedShipments.map((s) => ({
            shipment_id: s.shipmentId,
            order_number: s.orderNumber,
            eta: s.eta ? s.eta.toISOString() : null,
          })),
        },
        tx,
      );

      return { affected: updatedShipments, outboxMessages: [ctMessage] };
    });
  }
}
