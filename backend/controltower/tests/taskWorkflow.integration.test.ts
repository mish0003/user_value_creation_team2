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
describe('rejected demand and persistent task decisions', () => {
    it('creates an actionable shortage task without inventing an accepted order', async () => {
        await send(example('rejected_demand'));
        const body = await (await fetch(`${baseUrl}/api/tasks`)).json();
        expect(body.data.tasks).toHaveLength(1);
        expect(body.data.tasks[0]).toMatchObject({ reference: 'SKU02LW', customer_type: 'B2B', state: 'open', revision: 0 });
        expect(body.data.tasks[0].issue).toContain('requested 5, available 3');
        expect(body.data.tasks[0].next_action).toContain('2-unit shortfall');
        expect(await storage.client.order.count()).toBe(0);
    });
    it('assigns to the accepting operator, persists and rejects a conflicting decision', async () => {
        await send(example('rejected_demand'));
        const task = (await (await fetch(`${baseUrl}/api/tasks`)).json()).data.tasks[0];
        const url = `${baseUrl}/api/tasks/${encodeURIComponent(task.task_id)}/decision`;
        const decide = (operator: string, revision: number) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'accept', operator, revision }) });
        expect((await decide('Mikolaj', 0)).status).toBe(200);
        expect((await decide('Mees', 0)).status).toBe(409);
        const saved = await storage.client.taskDecision.findUniqueOrThrow({ where: { taskId: task.task_id } });
        expect(saved.assignee).toBe('Mikolaj');
        expect((await decide('Mees', saved.revision)).status).toBe(409);
    });
    it('hides deferred tasks until the chosen review time', async () => {
        await send(example('rejected_demand'));
        const task = (await (await fetch(`${baseUrl}/api/tasks`)).json()).data.tasks[0];
        const due = new Date(Date.now() + 3600000);
        const result = await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(task.task_id)}/decision`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'defer', operator: 'Mikolaj', revision: 0, review_at: due.toISOString(), reason: 'Awaiting stock' }) });
        expect(result.status).toBe(200);
        expect((await (await fetch(`${baseUrl}/api/tasks`)).json()).data.tasks).toEqual([]);
        const { TaskService } = await import('../src/services/TaskService.js');
        expect((await new TaskService().list(new Date(due.getTime() + 1)))[0].state).toBe('open');
    });
    it('requires an operator and a future review time with a reason', async () => {
        await send(example('rejected_demand'));
        const task = (await (await fetch(`${baseUrl}/api/tasks`)).json()).data.tasks[0];
        const url = `${baseUrl}/api/tasks/${encodeURIComponent(task.task_id)}/decision`;
        for (const body of [{ action: 'accept', operator: '', revision: 0 }, { action: 'defer', operator: 'Mikolaj', revision: 0 }, { action: 'defer', operator: 'Mikolaj', revision: 0, review_at: '2020-01-01T10:00:00Z', reason: 'Too late' }])
            expect((await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status).toBe(400);
    });
    it('closes the shortage after a later goods receipt for the SKU', async () => {
        await send(example('rejected_demand', '2026-11-28T10:00:00Z'));
        const receipt = example('goods_received', '2026-11-29T10:00:00Z');
        receipt.data.lines = [{ line_number: 1, sku: 'SKU02LW', quantity: 100 }];
        await send(receipt);
        expect((await (await fetch(`${baseUrl}/api/tasks`)).json()).data.tasks).toEqual([]);
    });
    it('also offers follow-up tasks for open order exceptions', async () => {
        await send(example('order_created'));
        await send(example('delivery_failed'));
        const body = await (await fetch(`${baseUrl}/api/tasks`)).json();
        expect(body.data.tasks).toEqual(expect.arrayContaining([expect.objectContaining({ reference: 'ORD-2026-000123', issue: 'failed delivery', responsible_party: 'DHL' })]));
    });

    it('sends a transport task to DHL rather than the previous lifecycle partner', async () => {
        await send(example('order_created'));
        await storage.client.order.update({where:{orderNumber:'ORD-2026-000123'},data:{openExceptions:'["carrier_capacity_shortage"]',responsiblePartner:'printing'}});
        const body = await (await fetch(`${baseUrl}/api/tasks`)).json();
        expect(body.data.tasks[0].responsible_party).toBe('DHL');
        expect(body.data.tasks[0].next_action).toContain('Contact DHL');
    });

});

it('omits legacy returns from order responses and tasks while preserving active printing problems',async()=>{
 const body=example('order_created');
 expect((await send(body)).status).toBe(202);
 await storage.client.order.update({where:{orderNumber:String(body.data.order_number)},data:{openExceptions:JSON.stringify(['return','print_breakdown'])}});
 const orders=await (await fetch(`${baseUrl}/api/orders`)).json();
 expect(orders.data.orders[0].open_exceptions).toEqual(['print_breakdown']);
 const tasks=await (await fetch(`${baseUrl}/api/tasks`)).json();
 expect(tasks.data.tasks).toHaveLength(1);
 expect(tasks.data.tasks[0].issue).toBe('print breakdown');
});
