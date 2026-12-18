import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '../src/generated/prisma/client.js';

// US-WS-09: "An automated test proves that two simultaneous orders for the last unit never both succeed."
//
// This test uses the real OrderService with a real, temporary SQLite database (all web shop migrations),
// and a small stand-in warehouse on a real HTTP port. The stand-in keeps the warehouse contract
// (contracts.md 5.1): all lines of an order are reserved together, or none, and the answer is
// 409 INSUFFICIENT_STOCK when the stock is too low. Printing and the control tower are not running,
// so their messages stay in the outbox, which is what happens when a partner is down.

const { holder } = vi.hoisted(() => ({ holder: { prisma: undefined as unknown } }));
vi.mock('../src/lib/prisma.js', () => ({
  get prisma() {
    return holder.prisma;
  },
}));
import { OrderService, NO_LONGER_AVAILABLE_MESSAGE } from '../src/services/OrderService.js';

let directory: string;
let prisma: PrismaClient;
let warehouse: Server;

// The stand-in warehouse: one product with a stock that the test sets
const mug = { sku: 'SKU02LW', name: 'Mug', size: 'L', colour: 'White', unit_price_cents: 1295 };
let available = 0;
let reservationsMade = 0;

function json(res: import('node:http').ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function startWarehouse(): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/products') {
      json(res, 200, { meta: {}, data: { products: [{ ...mug, available_quantity: available }] } });
      return;
    }
    if (req.method === 'POST' && req.url === '/api/reservations') {
      let text = '';
      req.on('data', (chunk) => (text += chunk));
      req.on('end', () => {
        const { data } = JSON.parse(text) as { data: { lines: { line_number: number; sku: string; quantity: number }[] } };
        const requested = data.lines.reduce((sum, line) => sum + line.quantity, 0);
        // Checking and taking the stock happen in one step, like the warehouse's database transaction
        if (requested > available) {
          json(res, 409, { meta: {}, error: { code: 'INSUFFICIENT_STOCK', message: 'Not enough stock', details: [{ sku: mug.sku, requested, available }] } });
          return;
        }
        available -= requested;
        const reservations = data.lines.map((line) => ({ ...line, reservation_ref: `RES-${String(++reservationsMade).padStart(6, '0')}` }));
        json(res, 201, { meta: {}, data: { reservations } });
      });
      return;
    }
    json(res, 404, { meta: {}, error: { code: 'NOT_FOUND', message: 'Not found' } });
  });
  return new Promise((resolve) => server.listen(0, () => resolve(server)));
}

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'webshop-last-unit-'));
  const path = join(directory, 'webshop.sqlite');
  const database = new Database(path);
  try {
    const migrations = new URL('../prisma/migrations/', import.meta.url);
    for (const name of readdirSync(migrations).sort()) {
      if (name !== 'migration_lock.toml') database.exec(readFileSync(new URL(`${name}/migration.sql`, migrations), 'utf8'));
    }
  } finally {
    database.close();
  }
  prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${path}` }) });
  holder.prisma = prisma;

  warehouse = await startWarehouse();
  process.env.WAREHOUSE_URL = `http://localhost:${(warehouse.address() as AddressInfo).port}/api`;
  // Nothing listens here, so messages to printing and the control tower stay in the outbox
  process.env.PRINTING_URL = 'http://localhost:1/api';
  process.env.CONTROLTOWER_URL = 'http://localhost:1/api';
});

beforeEach(async () => {
  await prisma.outboxMessage.deleteMany();
  await prisma.orderNumberCounter.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.user.deleteMany();
  available = 1;
  reservationsMade = 0;
});

afterAll(async () => {
  await prisma.$disconnect();
  warehouse.close();
  rmSync(directory, { recursive: true, force: true });
  delete process.env.WAREHOUSE_URL;
  delete process.env.PRINTING_URL;
  delete process.env.CONTROLTOWER_URL;
});

const address = {
  recipient_name: 'Test Customer', street: 'Edisonweg', house_number: '4', postal_code: '4382 NW', city: 'Vlissingen', country: 'NL',
};

async function customer(email: string) {
  const user = await prisma.user.create({
    data: { email, passwordHash: 'x', firstName: 'Test', lastName: 'Customer', accountType: 'personal' },
  });
  return {
    id: user.id, email, firstName: 'Test', lastName: 'Customer', accountType: 'personal', companyName: null,
    street: null, houseNumber: null, postalCode: null, city: null, country: null,
  };
}

describe('two customers order the last unit at the same moment (US-WS-09)', () => {
  it('only one order succeeds; the other sees "No longer available" and is not stored', async () => {
    const service = new OrderService();
    const [ann, bob] = await Promise.all([customer('ann@example.com'), customer('bob@example.com')]);
    const order = { lines: [{ sku: 'SKU02LW', quantity: 1 }], delivery_address: address, phone: '+31 6 12345678' };

    const results = await Promise.allSettled([service.placeOrder(order, ann), service.placeOrder(order, bob)]);

    const succeeded = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].reason).toMatchObject({ status: 409, code: 'INSUFFICIENT_STOCK', message: NO_LONGER_AVAILABLE_MESSAGE });

    // Exactly one order is stored, and the stock never went below zero
    expect(await prisma.order.count()).toBe(1);
    expect(available).toBe(0);

    // The rejected customer's demand is reported to the control tower
    const rejected = await prisma.outboxMessage.findMany({ where: { messageType: 'rejected_demand' } });
    expect(rejected).toHaveLength(1);
    expect(rejected[0].orderId).toBeNull();
  });

  it('holds for ten customers at once: one order, nine "No longer available"', async () => {
    const service = new OrderService();
    const customers = await Promise.all(Array.from({ length: 10 }, (_, i) => customer(`customer${i}@example.com`)));
    const order = { lines: [{ sku: 'SKU02LW', quantity: 1 }], delivery_address: address, phone: '+31 6 12345678' };

    const results = await Promise.allSettled(customers.map((c) => service.placeOrder(order, c)));

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(9);
    expect(await prisma.order.count()).toBe(1);
    expect(available).toBe(0);
  });

  it('gives two simultaneous orders their own order number when there is stock for both', async () => {
    available = 2;
    const service = new OrderService();
    const [ann, bob] = await Promise.all([customer('ann@example.com'), customer('bob@example.com')]);
    const order = { lines: [{ sku: 'SKU02LW', quantity: 1 }], delivery_address: address, phone: '+31 6 12345678' };

    const [first, second] = await Promise.all([service.placeOrder(order, ann), service.placeOrder(order, bob)]);

    expect(first.order.orderNumber).not.toBe(second.order.orderNumber);
    expect(await prisma.order.count()).toBe(2);
  });
});

describe('order numbers (US-WS-09)', () => {
  const year = new Date().getUTCFullYear();

  it('hands out 50 different numbers when they are claimed at the same moment', async () => {
    const service = new OrderService();
    const numbers = await Promise.all(Array.from({ length: 50 }, () => service.claimOrderNumber(year)));
    expect(new Set(numbers).size).toBe(50);
    expect(numbers.sort()[0]).toBe(`ORD-${year}-000001`);
  });

  it('continues after the highest stored order number, e.g. after the seeded demo orders', async () => {
    const user = await customer('seed@example.com');
    await prisma.order.create({
      data: {
        orderNumber: `ORD-${year}-000103`, userId: user.id, customerType: 'B2C', recipientName: 'x', street: 'x', houseNumber: '1',
        postalCode: 'x', city: 'x', country: 'NL', requiredDeliveryDate: '2026-12-04', promisedDeliveryDate: '2026-12-04',
      },
    });
    const service = new OrderService();
    expect(await service.claimOrderNumber(year)).toBe(`ORD-${year}-000104`);
    expect(await service.claimOrderNumber(year)).toBe(`ORD-${year}-000105`);
  });

  it('never hands out a number that is lower than a stored order of that year', async () => {
    const service = new OrderService();
    expect(await service.claimOrderNumber(year)).toBe(`ORD-${year}-000001`);
    const user = await customer('late@example.com');
    await prisma.order.create({
      data: {
        orderNumber: `ORD-${year}-000200`, userId: user.id, customerType: 'B2C', recipientName: 'x', street: 'x', houseNumber: '1',
        postalCode: 'x', city: 'x', country: 'NL', requiredDeliveryDate: '2026-12-04', promisedDeliveryDate: '2026-12-04',
      },
    });
    // The counter is at 1, the orders at 200: the next number continues after the orders
    expect(await service.claimOrderNumber(year)).toBe(`ORD-${year}-000201`);
  });
});
