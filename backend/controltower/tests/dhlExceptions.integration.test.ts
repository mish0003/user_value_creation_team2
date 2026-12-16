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
            if (name !== 'migration_lock.toml')
                database.exec(readFileSync(new URL(`${name}/migration.sql`, migrations), 'utf8'));
        }
    }
    finally {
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
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await storage.client.$disconnect();
    rmSync(directory, { recursive: true, force: true });
});
async function send(body: unknown) {
    return fetch(`${baseUrl}/api/events`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
}
describe('DHL exception lifecycle through real HTTP and SQLite', () => {
    it('opens each affected order with a capacity shortage and closes it on the end event', async () => {
        await send(example('order_created'));
        expect((await send(example('capacity_shortage', '2026-12-04T10:00:00Z'))).status).toBe(202);
        let body = await (await fetch(`${baseUrl}/api/orders/ORD-2026-000123`)).json();
        expect(body.data.open_exceptions).toContain('carrier_capacity_shortage');
        await send(example('capacity_shortage_ended', '2026-12-04T11:00:00Z'));
        body = await (await fetch(`${baseUrl}/api/orders/ORD-2026-000123`)).json();
        expect(body.data.open_exceptions).not.toContain('carrier_capacity_shortage');
    });
    it('keeps failed-delivery reason and next attempt in the feed and closes on retry', async () => {
        await send(example('order_created'));
        await send(example('delivery_failed', '2026-12-04T10:00:00Z'));
        let body = await (await fetch(`${baseUrl}/api/orders/ORD-2026-000123`)).json();
        expect(body.data.open_exceptions).toContain('failed_delivery');
        const feed = await (await fetch(`${baseUrl}/api/events?order_number=ORD-2026-000123`)).json();
        expect(feed.data.events[0].data).toMatchObject({ reason: 'customer_not_home', next_attempt_date: '2026-12-02' });
        await send(example('in_transit', '2026-12-04T11:00:00Z'));
        body = await (await fetch(`${baseUrl}/api/orders/ORD-2026-000123`)).json();
        expect(body.data.open_exceptions).not.toContain('failed_delivery');
        await send(example('delivery_failed', '2026-12-04T10:00:00Z'));
        body = await (await fetch(`${baseUrl}/api/orders/ORD-2026-000123`)).json();
        expect(body.data.open_exceptions).not.toContain('failed_delivery');
    });
});
