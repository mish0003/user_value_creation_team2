import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';

const tempDir = mkdtempSync(join(tmpdir(), 'dhl-outbox-tx-'));
const dbPath = join(tempDir, 'test.sqlite');
process.env.DATABASE_URL = `file:${dbPath}`;

const initSql = readFileSync(
  resolve(process.cwd(), 'prisma/migrations/20261126203730_init/migration.sql'),
  'utf8',
);
const outboxSql = readFileSync(
  resolve(process.cwd(), 'prisma/migrations/20261215180000_outbox_messages/migration.sql'),
  'utf8',
);

const rawDb = new Database(dbPath);
rawDb.exec(initSql);
rawDb.exec(outboxSql);

const { prisma } = await import('../src/lib/prisma.js');
const { ShipmentService } = await import('../src/services/ShipmentService.js');

const service = new ShipmentService();

const sampleAddress = {
  recipient_name: 'Test User',
  street: 'Main St',
  house_number: '1',
  postal_code: '4331 AA',
  city: 'Middelburg',
  country: 'NL',
};

beforeAll(() => {
  // DB is already initialized above before prisma loads
});

afterAll(async () => {
  await prisma.$disconnect();
  rawDb.close();
  rmSync(tempDir, { recursive: true, force: true });
});

beforeEach(async () => {
  rawDb.exec('DROP TRIGGER IF EXISTS fail_outbox_insert;');
  await prisma.outboxMessage.deleteMany();
  await prisma.shipmentLog.deleteMany();
  await prisma.shipment.deleteMany();
  await prisma.dailyCapacity.deleteMany();
});

describe('Transactional outbox with real SQLite', () => {
  it('saves status change and both outbox rows together for warehouse_to_printing delivered', async () => {
    const booked = await service.createBooking({
      orderNumber: 'ORD-2026-000501',
      leg: 'warehouse_to_printing',
      productType: 'Mug',
      size: 'one size',
      weightKg: 1.5,
      pickupAddress: sampleAddress,
      deliveryAddress: sampleAddress,
    });

    const result = await service.updateStatus(booked.shipmentId, { status: 'delivered' });
    expect(result).not.toBeNull();
    expect(result!.outboxMessages).toHaveLength(2);

    const outboxRows = await prisma.outboxMessage.findMany({ orderBy: { id: 'asc' } });
    expect(outboxRows.map((r) => [r.target, r.messageType])).toEqual([
      ['controltower', 'delivered'],
      ['printing', 'blanks_ready'],
    ]);
  });

  it('rolls back shipment status update if saving the outbox message fails', async () => {
    const booked = await service.createBooking({
      orderNumber: 'ORD-2026-000502',
      leg: 'print_to_customer',
      productType: 'T-shirt',
      size: 'M',
      weightKg: 0.5,
      pickupAddress: sampleAddress,
      deliveryAddress: sampleAddress,
    });

    rawDb.exec(`
      CREATE TRIGGER fail_outbox_insert
      BEFORE INSERT ON outbox_messages
      BEGIN
        SELECT RAISE(ABORT, 'simulated outbox write failure');
      END;
    `);

    await expect(
      service.updateStatus(booked.shipmentId, { status: 'picked_up' }),
    ).rejects.toThrow();

    const shipmentAfter = await prisma.shipment.findUnique({ where: { shipmentId: booked.shipmentId } });
    const outboxCount = await prisma.outboxMessage.count();

    expect(shipmentAfter?.status).toBe('booked');
    expect(outboxCount).toBe(0);
  });

  it('rolls back ETA update if saving the outbox message fails', async () => {
    const booked = await service.createBooking({
      orderNumber: 'ORD-2026-000503',
      leg: 'print_to_customer',
      productType: 'Cap',
      size: 'one size',
      weightKg: 0.3,
      pickupAddress: sampleAddress,
      deliveryAddress: sampleAddress,
    });
    const initialEta = new Date('2026-12-18T12:00:00Z');
    await service.updateStatus(booked.shipmentId, { status: 'in_transit', eta: initialEta });
    await prisma.outboxMessage.deleteMany();

    rawDb.exec(`
      CREATE TRIGGER fail_outbox_insert
      BEFORE INSERT ON outbox_messages
      BEGIN
        SELECT RAISE(ABORT, 'simulated outbox write failure');
      END;
    `);

    await expect(
      service.updateEta(booked.shipmentId, new Date('2026-12-20T15:00:00Z')),
    ).rejects.toThrow();

    const shipmentAfter = await prisma.shipment.findUnique({ where: { shipmentId: booked.shipmentId } });
    expect(shipmentAfter?.eta?.toISOString()).toBe(initialEta.toISOString());
    expect(await prisma.outboxMessage.count()).toBe(0);
  });

  it('rolls back capacity shortage logs if saving the outbox message fails', async () => {
    const booked = await service.createBooking({
      orderNumber: 'ORD-2026-000504',
      leg: 'print_to_customer',
      productType: 'Mug',
      size: 'L',
      weightKg: 0.7,
      pickupAddress: sampleAddress,
      deliveryAddress: sampleAddress,
    });

    rawDb.exec(`
      CREATE TRIGGER fail_outbox_insert
      BEFORE INSERT ON outbox_messages
      BEGIN
        SELECT RAISE(ABORT, 'simulated outbox write failure');
      END;
    `);

    await expect(
      service.reportCapacityShortage(booked.capacityDate!, 'No drivers'),
    ).rejects.toThrow();

    const shortageLogs = await prisma.shipmentLog.findMany({
      where: { eventType: 'capacity_shortage' },
    });
    expect(shortageLogs).toHaveLength(0);
    expect(await prisma.outboxMessage.count()).toBe(0);
  });
});
