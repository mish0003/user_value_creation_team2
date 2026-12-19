import { describe, it, expect, vi, beforeEach } from 'vitest';

const { findUnique, update, findMany, findManyLogs, createLog, updateManyLogs, createOutbox, txMock } = vi.hoisted(() => {
  const findUnique = vi.fn();
  const update = vi.fn();
  const findMany = vi.fn();
  const findManyLogs = vi.fn();
  const createLog = vi.fn();
  const updateManyLogs = vi.fn();
  const createOutbox = vi.fn();
  const txMock = {
    shipment: {
      findUnique,
      update,
      findMany,
    },
    shipmentLog: {
      findMany: findManyLogs,
      create: createLog,
      updateMany: updateManyLogs,
    },
    outboxMessage: {
      create: createOutbox,
    },
  };
  return { findUnique, update, findMany, findManyLogs, createLog, updateManyLogs, createOutbox, txMock };
});

vi.mock('../src/lib/prisma.js', () => ({
  prisma: {
    ...txMock,
    $transaction: async <T>(cb: (tx: typeof txMock) => Promise<T>) => cb(txMock),
  },
}));

import { ShipmentService } from '../src/services/ShipmentService.js';
import { ConflictError } from '../src/middleware/errorHandling.js';

const service = new ShipmentService();

beforeEach(() => {
  findUnique.mockReset();
  update.mockReset();
  findMany.mockReset();
  findManyLogs.mockReset();
  createLog.mockReset();
  updateManyLogs.mockReset();
  createOutbox.mockReset();
  createOutbox.mockImplementation(async ({ data }) => ({ id: 1, ...data }));
});

describe('ShipmentService.getShipments', () => {
  it('filters by leg and status when provided', async () => {
    findMany.mockResolvedValue([]);

    await service.getShipments(undefined, 'print_to_customer', 'failed_delivery');

    expect(findMany).toHaveBeenCalledWith({
      where: {
        leg: 'print_to_customer',
        status: 'failed_delivery',
      },
      orderBy: { id: 'asc' },
    });
  });
});

describe('ShipmentService.updateEta', () => {
  it('blocks ETA update on a booked shipment so status stays booked', async () => {
    findUnique.mockResolvedValue({
      id: 1,
      shipmentId: 'SHP-000312',
      orderNumber: 'ORD-2026-000123',
      status: 'booked',
      eta: new Date('2026-12-05T12:00:00Z'),
    });

    await expect(
      service.updateEta('SHP-000312', new Date('2026-12-06T18:00:00Z')),
    ).rejects.toThrow(ConflictError);

    expect(update).not.toHaveBeenCalled();
  });

  it('blocks ETA update on a failed_delivery shipment so status and exception stay intact', async () => {
    findUnique.mockResolvedValue({
      id: 2,
      shipmentId: 'SHP-000313',
      orderNumber: 'ORD-2026-000124',
      status: 'failed_delivery',
      eta: new Date('2026-12-05T12:00:00Z'),
    });

    await expect(
      service.updateEta('SHP-000313', new Date('2026-12-07T10:00:00Z')),
    ).rejects.toThrow(ConflictError);

    expect(update).not.toHaveBeenCalled();
  });
});

describe('ShipmentService.updateStatus', () => {
  it('blocks status changes once a shipment is delivered', async () => {
    findUnique.mockResolvedValue({
      id: 3,
      shipmentId: 'SHP-000314',
      orderNumber: 'ORD-2026-000125',
      status: 'delivered',
      deliveredAt: new Date('2026-12-03T12:00:00Z'),
      eta: new Date('2026-12-03T12:00:00Z'),
    });

    await expect(
      service.updateStatus('SHP-000314', { status: 'picked_up' }),
    ).rejects.toThrow(ConflictError);

    expect(update).not.toHaveBeenCalled();
  });
});

describe('ShipmentService.reportCapacityShortage', () => {
  it('throws ConflictError if a shortage is already active for that date', async () => {
    findManyLogs.mockResolvedValue([{ id: 10, eventType: 'capacity_shortage', resolved: false }]);

    await expect(
      service.reportCapacityShortage('2026-12-06', 'Vans available, no drivers'),
    ).rejects.toThrow(ConflictError);

    expect(createLog).not.toHaveBeenCalled();
  });

  it('only marks selected open shipments when shipmentIds are provided', async () => {
    findManyLogs.mockResolvedValue([]);
    findMany.mockResolvedValue([
      { id: 1, shipmentId: 'SHP-000301', orderNumber: 'ORD-2026-000101', status: 'booked' },
    ]);

    const { affected, outboxMessages } = await service.reportCapacityShortage(
      '2026-12-06',
      'Vans available, no drivers',
      ['SHP-000301'],
    );

    expect(findMany).toHaveBeenCalledWith({
      where: {
        shipmentId: { in: ['SHP-000301'] },
        status: { not: 'delivered' },
      },
      orderBy: { id: 'asc' },
    });
    expect(affected).toHaveLength(1);
    expect(createLog).toHaveBeenCalledTimes(1);
    expect(outboxMessages).toHaveLength(1);
    expect(outboxMessages[0].messageType).toBe('capacity_shortage');
  });
});

describe('ShipmentService.endCapacityShortage', () => {
  it('updates the ETA of each affected shipment when ending a shortage', async () => {
    const oldEta = new Date('2026-12-06T12:00:00Z');
    const newEta = new Date('2026-12-08T15:00:00Z');

    findManyLogs.mockResolvedValue([
      {
        id: 21,
        shipment: {
          id: 1,
          shipmentId: 'SHP-000301',
          orderNumber: 'ORD-2026-000101',
          status: 'booked',
          eta: oldEta,
        },
      },
    ]);
    update.mockResolvedValue({
      id: 1,
      shipmentId: 'SHP-000301',
      orderNumber: 'ORD-2026-000101',
      status: 'booked',
      eta: newEta,
    });

    const { affected: updated, outboxMessages } = await service.endCapacityShortage('2026-12-06', newEta);

    expect(updateManyLogs).toHaveBeenCalledWith({
      where: { id: { in: [21] } },
      data: { resolved: true },
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 1 },
        data: expect.objectContaining({ eta: newEta }),
      }),
    );
    expect(updated[0].eta).toEqual(newEta);
    expect(outboxMessages).toHaveLength(1);
    expect(outboxMessages[0].messageType).toBe('capacity_shortage_ended');
  });
});

describe('ShipmentService.updateStatus stuck_in_customs', () => {
  it('allows stuck_in_customs on hk_to_warehouse shipments and queues control tower event', async () => {
    findUnique.mockResolvedValue({
      id: 1,
      shipmentId: 'SHP-000301',
      orderNumber: 'PO-2026-000045',
      leg: 'hk_to_warehouse',
      status: 'in_transit',
      eta: new Date('2026-12-15T16:00:00Z'),
      deliveredAt: null,
    });
    update.mockResolvedValue({
      id: 1,
      shipmentId: 'SHP-000301',
      orderNumber: 'PO-2026-000045',
      leg: 'hk_to_warehouse',
      status: 'stuck_in_customs',
      eta: new Date('2026-12-15T16:00:00Z'),
      deliveredAt: null,
    });

    const result = await service.updateStatus('SHP-000301', { status: 'stuck_in_customs' });

    expect(result).not.toBeNull();
    expect(result!.shipment.status).toBe('stuck_in_customs');
    expect(result!.outboxMessages).toHaveLength(1);
    expect(result!.outboxMessages[0].target).toBe('controltower');
    expect(result!.outboxMessages[0].messageType).toBe('stuck_in_customs');
  });

  it('rejects stuck_in_customs on non-HK legs with ConflictError', async () => {
    findUnique.mockResolvedValue({
      id: 2,
      shipmentId: 'SHP-000303',
      orderNumber: 'ORD-2026-000102',
      leg: 'print_to_customer',
      status: 'in_transit',
      eta: new Date('2026-12-15T16:00:00Z'),
      deliveredAt: null,
    });

    await expect(
      service.updateStatus('SHP-000303', { status: 'stuck_in_customs' }),
    ).rejects.toThrow(ConflictError);

    expect(update).not.toHaveBeenCalled();
  });
});
