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

describe('US-CT-17 operational open-order overview', () => {
  it('lists every open lifecycle stage and the partner expected to send the next update', async () => {
    const paths = [[], ['sent_to_print'], ['printed'], ['picked_up'], ['in_transit']];
    const partners = ['warehouse', 'printing', 'dhl', 'dhl', 'dhl'];
    for (let index = 0; index < paths.length; index++) {
      const number = `ORD-2026-${String(index + 1).padStart(6, '0')}`;
      for (const type of ['order_created', ...paths[index]]) {
        const event = example(type);
        event.data.order_number = number;
        expect((await send(event)).status).toBe(202);
      }
    }
    const result = await (await fetch(`${baseUrl}/api/orders`)).json();
    expect(result.data.orders).toHaveLength(5);
    expect(result.data.orders.map((order: { responsible_partner: string }) => order.responsible_partner)).toEqual(partners);
    // The creator is the webshop, but the next update comes from the warehouse.
    expect(result.data.orders[0]).toMatchObject({ status: 'received_reserved', responsible_partner: 'warehouse' });
  });

  it('removes a delivered order from the open list while preserving its database record', async () => {
    expect((await send(example('order_created'))).status).toBe(202);
    expect((await send(example('delivered'))).status).toBe(202);
    const result = await (await fetch(`${baseUrl}/api/orders`)).json();
    expect(result.data.orders).toEqual([]);
    expect(await storage.client.order.count()).toBe(1);
    expect((await storage.client.order.findFirstOrThrow()).responsiblePartner).toBeNull();
  });
});
