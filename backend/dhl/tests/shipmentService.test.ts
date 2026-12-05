import { describe, it, expect, vi, beforeEach } from 'vitest';

const { findUnique, update, findMany, createLog, updateManyLogs } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
  findMany: vi.fn(),
  createLog: vi.fn(),
  updateManyLogs: vi.fn(),
}));

vi.mock('../src/lib/prisma.js', () => ({
  prisma: {
    shipment: {
      findUnique,
      update,
      findMany,
    },
    shipmentLog: {
      findMany: vi.fn(),
      create: createLog,
      updateMany: updateManyLogs,
    },
  },
}));

import { ShipmentService } from '../src/services/shipmentService.js';
import { ConflictError } from '../src/middleware/errorHandling.js';

const service = new ShipmentService();

beforeEach(() => {
  findUnique.mockReset();
  update.mockReset();
  findMany.mockReset();
  createLog.mockReset();
  updateManyLogs.mockReset();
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
