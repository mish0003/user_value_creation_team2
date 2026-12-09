import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import Database from 'better-sqlite3';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { envelope, example } from './helpers/events.js';

// US-CT-05 through real HTTP and a real SQLite database. A customs hold is a supply problem: the warehouse only accepts
// orders whose stock it reserved, so no order waits for a held shipment. The messages go to the feed; no order changes.
const storage = vi.hoisted(() => ({ client: null as unknown as PrismaClient }));
vi.mock('../src/lib/prisma.js', () => ({ get prisma() { return storage.client; } }));
import { app } from '../src/app.js';

let directory: string;
let server: Server;
let baseUrl: string;

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'controltower-customs-'));
  const path = join(directory, 'orders.sqlite');
  const database = new Database(path);
  try {
    const migrations = new URL('../prisma/migrations/', import.meta.url);
    for (const name of readdirSync(migrations).sort()) {
      if (name !== 'migration_lock.toml') database.exec(readFileSync(new URL(`${name}/migration.sql`, migrations), 'utf8'));
    }
  } finally {
    database.close();
  }
  storage.client = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${path}` }) });
  server = app.listen(0);
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
});

beforeEach(async () => {
  await storage.client.event.deleteMany();
  await storage.client.order.deleteMany();
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await storage.client.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

async function send(body: unknown) {
  return fetch(`${baseUrl}/api/events`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

async function exceptionsOf(orderNumber: string): Promise<string[]> {
  const body = await (await fetch(`${baseUrl}/api/orders/${orderNumber}`)).json();
  return body.data.open_exceptions;
}

// An order with one line of the given SKU
function order(orderNumber: string, sku: string, sentAt = '2026-11-28T09:00:00Z') {
  const body = example('order_created', sentAt);
  body.data.order_number = orderNumber;
  body.data.lines = [{ line_number: 1, sku, quantity: 2, unit_price_cents: 1295 }];
  return body;
}

// A hold or release of a shipment with one line of the given SKU
function customs(type: 'customs_hold' | 'customs_released', asnNumber: string, sku: string, sentAt: string) {
  const body = example(type, sentAt);
  body.data.asn_number = asnNumber;
  body.data.lines = [{ line_number: 1, sku, quantity: 300 }];
  return body;
}

describe('customs holds from Hong Kong (US-CT-05)', () => {
  it('stores the hold and the release in the feed of the Hong Kong supplier', async () => {
    expect((await send(customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z'))).status).toBe(202);
    expect((await send(customs('customs_released', 'ASN-000044', 'SKU02LW', '2026-11-29T09:00:00Z'))).status).toBe(202);

    const feed = await (await fetch(`${baseUrl}/api/events?source=hongkong`)).json();
    expect(feed.data.events.map((event: { meta: { message_type: string } }) => event.meta.message_type)).toEqual(['customs_released', 'customs_hold']);
    expect(feed.data.events[1].data).toMatchObject({ asn_number: 'ASN-000044', customs_location: 'Port of Rotterdam', expected_release_date: '2026-12-12' });
  });

  it('does not change any order, also not one that needs a held SKU, because its stock is already reserved', async () => {
    await send(order('ORD-2026-000123', 'SKU02LW'));
    const before = await (await fetch(`${baseUrl}/api/orders/ORD-2026-000123`)).json();

    await send(customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z'));

    const after = await (await fetch(`${baseUrl}/api/orders/ORD-2026-000123`)).json();
    expect(await exceptionsOf('ORD-2026-000123')).toEqual([]);
    expect(after.data.status).toBe(before.data.status);
    expect(after.data.last_update_at).toBe(before.data.last_update_at);
    const orderFeed = await (await fetch(`${baseUrl}/api/events?order_number=ORD-2026-000123`)).json();
    expect(orderFeed.data.events.map((event: { meta: { message_type: string } }) => event.meta.message_type)).toEqual(['order_created']);
  });

  it('makes no task; the dashboard shows the hold as an alert of the shipment', async () => {
    await send(order('ORD-2026-000123', 'SKU02LW'));
    await send(customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z'));

    const body = await (await fetch(`${baseUrl}/api/tasks`)).json();
    expect(body.data.tasks.filter((task: { issue: string }) => task.issue.includes('customs'))).toEqual([]);
  });

  it('stores the same hold only once', async () => {
    const hold = customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z');
    await send(hold);

    const again = await (await send(hold)).json();

    expect(again.data.duplicate).toBe(true);
    expect(await storage.client.event.count({ where: { messageType: 'customs_hold' } })).toBe(1);
  });

  it('rejects a customs hold without a location with 400', async () => {
    const body = example('customs_hold');
    delete body.data.customs_location;
    const response = await send(body);
    expect(response.status).toBe(400);
    expect((await response.json()).error.details[0].field).toBe('data.customs_location');
  });
});
