import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import Database from 'better-sqlite3';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { example } from './helpers/events.js';

const storage = vi.hoisted(() => ({ client: null as unknown as PrismaClient }));
vi.mock('../src/lib/prisma.js', () => ({ get prisma() { return storage.client; } }));
import { app } from '../src/app.js';

let directory: string;
let server: Server;
let baseUrl: string;

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'controltower-intake-'));
  const path = join(directory, 'orders.sqlite');
  const database = new Database(path);
  try {
    const migrations = new URL('../prisma/migrations/', import.meta.url);
    for (const name of readdirSync(migrations).sort()) {
      if (name !== 'migration_lock.toml') database.exec(readFileSync(new URL(`${name}/migration.sql`, migrations), 'utf8'));
    }
  } finally { database.close(); }
  storage.client = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${path}` }) });
  server = app.listen(0);
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
});
beforeEach(async () => {
  await storage.client.event.deleteMany();
  await storage.client.order.deleteMany();
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await storage.client.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

async function send(body: unknown) {
  return fetch(`${baseUrl}/api/events`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

describe('US-CT-01 web shop order intake through HTTP and SQLite', () => {
  it.each(['B2C', 'B2B'])('shows a new %s order as Received + Reserved and retains its full original details', async (customerType) => {
    const event = example('order_created');
    event.data.customer_type = customerType;
    // Optional personalisation travels unchanged in the existing envelope; no new message type is introduced.
    event.data.lines = [{
      line_number: 1, sku: 'SKU02LW', quantity: 2, unit_price_cents: 1295,
      photo_url: 'http://webshop:3001/api/uploads/customer-photo.png', text: 'Happy birthday',
    }, { line_number: 2, sku: 'SKU01SM', quantity: 1, unit_price_cents: 895 }];
    expect((await send(event)).status).toBe(202);

    const overview = await (await fetch(`${baseUrl}/api/orders`)).json();
    expect(overview.data.orders).toEqual([expect.objectContaining({
      order_number: event.data.order_number, customer_type: customerType,
      status: 'received_reserved', responsible_partner: 'warehouse',
      promised_delivery_date: event.data.promised_delivery_date,
    })]);
    const feed = await (await fetch(`${baseUrl}/api/events?order_number=${event.data.order_number}`)).json();
    expect(feed.data.events).toHaveLength(1);
    expect(feed.data.events[0].data).toEqual(event.data);
    const stored = await storage.client.event.findUniqueOrThrow({ where: { messageId: event.meta.message_id } });
    expect(JSON.parse(stored.envelope).data).toEqual(event.data);
  });

  it('does not create a second order or event when the web shop retries the same message', async () => {
    const event = example('order_created');
    const first = await (await send(event)).json();
    const retry = await (await send(event)).json();
    expect(retry.data).toEqual({ event_id: first.data.event_id, duplicate: true });
    expect(await storage.client.order.count()).toBe(1);
    expect(await storage.client.event.count()).toBe(1);
  });

  it.each(['lines', 'delivery_address', 'required_delivery_date', 'promised_delivery_date', 'customer_type'])(
    'rejects an order missing %s without storing a partial order or event', async (field) => {
      const event = example('order_created');
      delete event.data[field];
      const response = await send(event);
      expect(response.status).toBe(400);
      expect((await response.json()).error.details).toEqual(expect.arrayContaining([expect.objectContaining({ field: `data.${field}` })]));
      expect(await storage.client.order.count()).toBe(0);
      expect(await storage.client.event.count()).toBe(0);
    },
  );

  it('keeps rejected demand in the feed without inventing an accepted order', async () => {
    expect((await send(example('rejected_demand'))).status).toBe(202);
    expect(await storage.client.order.count()).toBe(0);
    expect(await storage.client.event.count()).toBe(1);
  });
});
