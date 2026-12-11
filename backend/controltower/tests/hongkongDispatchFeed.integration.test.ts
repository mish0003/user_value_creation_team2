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

// US-CT-06 through real HTTP and a real SQLite database: a Hong Kong dispatch notice lands in the message feed
const storage = vi.hoisted(() => ({ client: null as unknown as PrismaClient }));
vi.mock('../src/lib/prisma.js', () => ({ get prisma() { return storage.client; } }));
import { app } from '../src/app.js';

let directory: string;
let server: Server;
let baseUrl: string;

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'controltower-dispatch-feed-'));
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

function send(body: unknown) {
  return fetch(`${baseUrl}/api/events`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

async function feed(query = '') {
  const body = await (await fetch(`${baseUrl}/api/events${query}`)).json();
  return body.data.events as { meta: { message_type: string; source: string }; data: Record<string, unknown> }[];
}

describe('Hong Kong dispatch notices in the message feed (US-CT-06)', () => {
  it('accepts the notice and shows it in the feed with PO, lines and ETA', async () => {
    const notice = example('po_dispatched', '2026-11-28T08:00:01Z');

    const response = await send(notice);
    expect(response.status).toBe(202);

    const [event] = await feed();
    expect(event.meta).toMatchObject({ message_type: 'po_dispatched', source: 'hongkong' });
    expect(event.data).toMatchObject({
      po_number: 'PO-2026-000045',
      lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 200 }],
      dispatched_at: '2026-11-28T08:00:00Z',
      eta: '2026-12-20T00:00:00Z',
    });
  });

  it('shows the notice when the feed is filtered on the Hong Kong supplier, not on other partners', async () => {
    await send(example('po_dispatched', '2026-11-28T08:00:01Z'));
    await send(example('order_created', '2026-11-28T09:00:00Z'));

    expect((await feed('?source=hongkong')).map((event) => event.meta.message_type)).toEqual(['po_dispatched']);
    expect((await feed('?source=webshop')).map((event) => event.meta.message_type)).toEqual(['order_created']);
  });

  it('does not change any order: a dispatch notice is for the feed only', async () => {
    await send(example('order_created', '2026-11-28T07:00:00Z'));
    const before = await (await fetch(`${baseUrl}/api/orders/ORD-2026-000123`)).json();

    await send(example('po_dispatched', '2026-11-28T08:00:01Z'));

    const after = await (await fetch(`${baseUrl}/api/orders/ORD-2026-000123`)).json();
    expect(after.data.status).toBe(before.data.status);
    expect(after.data.last_update_at).toBe(before.data.last_update_at);
  });

  it('stores a notice that is sent again (Resend) only once', async () => {
    const notice = example('po_dispatched', '2026-11-28T08:00:01Z');
    await send(notice);

    const again = await (await send(notice)).json();

    expect(again.data.duplicate).toBe(true);
    expect(await feed()).toHaveLength(1);
  });

  it('refuses a notice without lines with 400', async () => {
    const notice = example('po_dispatched');
    notice.data.lines = [];
    const response = await send(notice);
    expect(response.status).toBe(400);
    expect((await response.json()).error.details[0].field).toBe('data.lines');
  });

  it('refuses a dispatch notice that does not come from the Hong Kong supplier', async () => {
    const notice = example('po_dispatched');
    notice.meta.source = 'warehouse';
    const response = await send(notice);
    expect(response.status).toBe(400);
  });
});
