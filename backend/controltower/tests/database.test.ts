import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let directory: string;
let path: string;
let prisma: PrismaClient;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'controltower-prisma-'));
  path = join(directory, 'database.sqlite');
  const database = new Database(path);
  try {
    const migrations = new URL('../prisma/migrations/', import.meta.url);
    for (const name of readdirSync(migrations).sort()) {
      if (name === 'migration_lock.toml') continue;
      database.exec(readFileSync(new URL(`${name}/migration.sql`, migrations), 'utf8'));
    }
  } finally {
    database.close();
  }
  prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${path}` }) });
});

afterEach(async () => {
  await prisma.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

describe('Order projection migrations and Prisma storage', () => {
  it('persists an order and its exceptions across client reconnections', async () => {
    await prisma.order.create({ data: {
      orderNumber: 'ORD-2026-000123', customerType: 'B2B', status: 'in_transit',
      openExceptions: '["failed_delivery"]', promisedDeliveryDate: '2026-11-30',
      lastUpdateAt: new Date('2026-11-26T12:00:00Z'), responsiblePartner: 'dhl',
    } });
    await prisma.$disconnect();
    prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${path}` }) });
    const order = await prisma.order.findUniqueOrThrow({ where: { orderNumber: 'ORD-2026-000123' } });
    expect(JSON.parse(order.openExceptions)).toEqual(['failed_delivery']);
    expect(order.lastUpdateAt.toISOString()).toBe('2026-11-26T12:00:00.000Z');
    expect(order.responsiblePartner).toBe('dhl');
  });

  it('gives the migrated exception column a valid empty JSON default', async () => {
    await prisma.$executeRaw`
      INSERT INTO orders (order_number, customer_type, promised_delivery_date, last_update_at)
      VALUES ('ORD-2026-000124', 'B2C', '2026-11-30', '2026-11-26T12:00:00Z')
    `;
    const order = await prisma.order.findUniqueOrThrow({ where: { orderNumber: 'ORD-2026-000124' } });
    expect(order.status).toBe('received_reserved');
    expect(JSON.parse(order.openExceptions)).toEqual([]);
  });
});
