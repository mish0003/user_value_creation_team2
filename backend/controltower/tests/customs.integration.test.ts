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

// US-CT-05 through real HTTP and a real SQLite database: customs_hold opens in_customs, customs_released closes it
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

describe('In customs on affected orders (US-CT-05)', () => {
  it('opens in_customs on the waiting orders that need a held SKU, and the release closes it', async () => {
    await send(order('ORD-2026-000123', 'SKU02LW'));
    await send(order('ORD-2026-000124', 'SKU03MP'));

    const response = await send(customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z'));
    expect(response.status).toBe(202);
    expect(await exceptionsOf('ORD-2026-000123')).toEqual(['in_customs']);
    expect(await exceptionsOf('ORD-2026-000124')).toEqual([]);

    await send(customs('customs_released', 'ASN-000044', 'SKU02LW', '2026-11-29T09:00:00Z'));
    expect(await exceptionsOf('ORD-2026-000123')).toEqual([]);
  });

  it('does not mark an order whose blanks are already picked', async () => {
    await send(order('ORD-2026-000123', 'SKU02LW'));
    await send(example('sent_to_print', '2026-11-28T10:00:00Z'));

    await send(customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z'));

    expect(await exceptionsOf('ORD-2026-000123')).toEqual([]);
  });

  it('closes in_customs when the blanks are picked while the shipment is still held', async () => {
    await send(order('ORD-2026-000123', 'SKU02LW'));
    await send(customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z'));

    await send(example('sent_to_print', '2026-11-28T12:00:00Z'));

    expect(await exceptionsOf('ORD-2026-000123')).toEqual([]);
  });

  it('leaves an order alone at the release when it was sent to print meanwhile', async () => {
    await send(order('ORD-2026-000123', 'SKU02LW'));
    await send(customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z'));
    await send(example('sent_to_print', '2026-11-28T12:00:00Z'));

    await send(customs('customs_released', 'ASN-000044', 'SKU02LW', '2026-11-29T09:00:00Z'));

    const body = await (await fetch(`${baseUrl}/api/orders/ORD-2026-000123`)).json();
    expect(body.data.last_update_at).toBe('2026-11-28T12:00:00.000Z');
    const feed = await (await fetch(`${baseUrl}/api/events?order_number=ORD-2026-000123`)).json();
    expect(feed.data.events.map((event: { meta: { message_type: string } }) => event.meta.message_type)).not.toContain('customs_released');
  });

  it('keeps in_customs while another held shipment still affects the order', async () => {
    await send(order('ORD-2026-000123', 'SKU02LW'));
    await send(customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z'));
    await send(customs('customs_hold', 'ASN-000046', 'SKU02LW', '2026-11-28T12:00:00Z'));

    await send(customs('customs_released', 'ASN-000044', 'SKU02LW', '2026-11-29T09:00:00Z'));
    expect(await exceptionsOf('ORD-2026-000123')).toEqual(['in_customs']);

    await send(customs('customs_released', 'ASN-000046', 'SKU02LW', '2026-11-29T10:00:00Z'));
    expect(await exceptionsOf('ORD-2026-000123')).toEqual([]);
  });

  it('keeps other exceptions of the order', async () => {
    await send(order('ORD-2026-000123', 'SKU02LW'));
    await send(envelope('print_breakdown', 'printing', { affected_order_numbers: ['ORD-2026-000123'], expected_repair_at: '2026-11-29T12:00:00Z' }, '2026-11-28T10:00:00Z'));

    await send(customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z'));
    expect((await exceptionsOf('ORD-2026-000123')).sort()).toEqual(['in_customs', 'print_breakdown']);

    await send(customs('customs_released', 'ASN-000044', 'SKU02LW', '2026-11-29T09:00:00Z'));
    expect(await exceptionsOf('ORD-2026-000123')).toEqual(['print_breakdown']);
  });

  it('changes nothing when the same hold arrives twice', async () => {
    await send(order('ORD-2026-000123', 'SKU02LW'));
    const hold = customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z');
    await send(hold);

    const again = await (await send(hold)).json();

    expect(again.data.duplicate).toBe(true);
    expect(await exceptionsOf('ORD-2026-000123')).toEqual(['in_customs']);
    expect(await storage.client.event.count({ where: { messageType: 'customs_hold' } })).toBe(1);
  });

  it('stores a hold that affects no order in the feed only', async () => {
    const response = await send(customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z'));
    expect(response.status).toBe(202);

    const feed = await (await fetch(`${baseUrl}/api/events?source=hongkong`)).json();
    expect(feed.data.events.map((event: { meta: { message_type: string } }) => event.meta.message_type)).toEqual(['customs_hold']);
  });

  it('shows the hold and the release in the feed of each affected order', async () => {
    await send(order('ORD-2026-000123', 'SKU02LW'));
    await send(customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z'));
    await send(customs('customs_released', 'ASN-000044', 'SKU02LW', '2026-11-29T09:00:00Z'));

    const feed = await (await fetch(`${baseUrl}/api/events?order_number=ORD-2026-000123`)).json();
    expect(feed.data.events.map((event: { meta: { message_type: string } }) => event.meta.message_type))
      .toEqual(['customs_released', 'customs_hold', 'order_created']);
  });

  it('makes a task for the Hong Kong supplier', async () => {
    await send(order('ORD-2026-000123', 'SKU02LW'));
    await send(customs('customs_hold', 'ASN-000044', 'SKU02LW', '2026-11-28T11:00:00Z'));

    const body = await (await fetch(`${baseUrl}/api/tasks`)).json();
    const task = body.data.tasks.find((item: { reference: string; issue: string }) => item.reference === 'ORD-2026-000123' && item.issue === 'in customs');
    expect(task).toMatchObject({ responsible_party: 'Hong Kong supplier', next_action: 'Contact the Hong Kong supplier about the customs release' });
  });

  it('rejects a customs hold without a location with 400', async () => {
    const body = example('customs_hold');
    delete body.data.customs_location;
    const response = await send(body);
    expect(response.status).toBe(400);
    expect((await response.json()).error.details[0].field).toBe('data.customs_location');
  });
});
