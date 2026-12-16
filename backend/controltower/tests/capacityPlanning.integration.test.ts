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
  await storage.client.capacityPlan.deleteMany();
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

describe('Supervisor capacity planning', () => {
  const url = '/api/management/capacity';
  const range = '?role=supervisor&from=2026-12-01&to=2026-12-03';
  async function save(partner: string, value: unknown, role = 'supervisor') {
    return fetch(`${baseUrl}${url}/${partner}/2026-12-02?role=${role}`, {
      method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(value),
    });
  }
  it('keeps unspecified limits unknown, persists explicit zero, and marks only strict excess', async () => {
    const body=example('order_created');body.data.promised_delivery_date='2026-12-02';
    expect((await send(body)).status).toBe(202);
    let data=(await (await fetch(`${baseUrl}${url}${range}`)).json()).data;
    expect(data.days).toHaveLength(3);
    expect(data.days[1]).toMatchObject({forecast_orders:1,printing:{planned_orders:null,over_capacity:null}});
    expect((await save('printing',{planned_orders:0,updated_by:'Mikolaj'})).status).toBe(200);
    expect((await save('dhl',{planned_orders:1,updated_by:'Mikolaj'})).status).toBe(200);
    data=(await (await fetch(`${baseUrl}${url}${range}`)).json()).data;
    expect(data).toMatchObject({source:'supervisor_plan',unit:'orders_per_day'});
    expect(data.days[1].printing).toMatchObject({planned_orders:0,over_capacity:true,updated_by:'Mikolaj'});
    expect(data.days[1].dhl).toMatchObject({planned_orders:1,over_capacity:false});
    expect(await storage.client.capacityPlan.count()).toBe(2);
    expect((await fetch(`${baseUrl}${url}/printing/2026-12-02?role=supervisor`,{method:'DELETE'})).status).toBe(200);
    data=(await (await fetch(`${baseUrl}${url}${range}`)).json()).data;
    expect(data.days[1].printing.planned_orders).toBeNull();
  });
  it('rejects operator reads and writes and invalid planning inputs',async()=>{
    expect((await fetch(`${baseUrl}${url}?role=operator&from=2026-12-01&to=2026-12-02`)).status).toBe(403);
    expect((await save('dhl',{planned_orders:5,updated_by:'M'},'operator')).status).toBe(403);
    expect((await fetch(`${baseUrl}${url}/dhl/2026-12-02?role=operator`,{method:'DELETE'})).status).toBe(403);
    for(const input of [{planned_orders:-1,updated_by:'M'},{planned_orders:1.5,updated_by:'M'},{planned_orders:5,updated_by:' '}]) expect((await save('dhl',input)).status).toBe(400);
    expect((await save('warehouse',{planned_orders:1,updated_by:'M'})).status).toBe(400);
    for(const params of ['from=2026-02-30&to=2026-03-01','from=2026-12-10&to=2026-12-01','from=2026-12-01&to=2027-01-05']) expect((await fetch(`${baseUrl}${url}?role=supervisor&${params}`)).status).toBe(400);
    expect(await storage.client.capacityPlan.count()).toBe(0);
  });
});
