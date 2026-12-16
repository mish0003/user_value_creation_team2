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

describe('US-CT-19 real order status lookup', () => {
  it('retrieves the persisted order with every open exception and the latest partner event', async () => {
    for (const [type, time] of [['order_created', '10'], ['print_breakdown', '11'], ['delivery_failed', '12']]) {
      expect((await send(example(type, `2026-11-28T${time}:00:00Z`))).status).toBe(202);
    }
    const response = await fetch(`${baseUrl}/api/orders/ORD-2026-000123`);
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({
      order_number: 'ORD-2026-000123', promised_delivery_date: '2026-12-04',
      open_exceptions: ['print_breakdown', 'failed_delivery'],
      last_event: { message_type: 'delivery_failed', source: 'dhl', sent_at: '2026-11-28T12:00:00.000Z' }, eta: null,
    });
  });
  it('uses the latest partner time rather than receipt order for last_event', async () => {
    for (const [type, time] of [['order_created', '10'], ['delivered', '12'], ['sent_to_print', '11']]) {
      expect((await send(example(type, `2026-11-28T${time}:00:00Z`))).status).toBe(202);
    }
    const result = await (await fetch(`${baseUrl}/api/orders/ORD-2026-000123`)).json();
    expect(result.data.status).toBe('delivered');
    expect(result.data.last_event.message_type).toBe('delivered');
  });
});
