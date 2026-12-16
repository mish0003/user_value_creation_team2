import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '../src/generated/prisma/client.js';

// US-WS-15: "Outgoing messages are saved before they are sent. Unsent messages are retried automatically
// until they are received. A message that has been received is never sent a second time."
//
// This test uses the real OutboxService and OrderService with a real, temporary SQLite database (all web shop
// migrations). Printing, the control tower and the warehouse are small stand-ins on real HTTP ports.
// Printing and the control tower can be switched off, made slow, and count every message_id they receive.

const { holder } = vi.hoisted(() => ({ holder: { prisma: undefined as unknown } }));
vi.mock('../src/lib/prisma.js', () => ({
  get prisma() {
    return holder.prisma;
  },
}));
import { OutboxService } from '../src/services/OutboxService.js';
import { OrderService } from '../src/services/OrderService.js';

let directory: string;
let prisma: PrismaClient;
let servers: Server[] = [];

// What the stand-in partners do and what they received
const partners = { up: false, delayMs: 0, received: [] as string[] };

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let text = '';
    req.on('data', (chunk) => (text += chunk));
    req.on('end', () => resolve(text));
  });
}

// Printing (POST /api/print-jobs) and the control tower (POST /api/events): both count each message_id they get
function startPartner(): Promise<Server> {
  const server = createServer(async (req, res) => {
    const text = await readBody(req);
    if (!partners.up) {
      json(res, 503, { meta: {}, error: { code: 'INTERNAL_ERROR', message: 'Service unavailable' } });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, partners.delayMs));
    partners.received.push((JSON.parse(text) as { meta: { message_id: string } }).meta.message_id);
    json(res, req.url === '/api/events' ? 202 : 201, { meta: {}, data: {} });
  });
  return new Promise((resolve) => server.listen(0, () => resolve(server)));
}

// The warehouse: one mug with plenty of stock
function startWarehouse(): Promise<Server> {
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/api/products') {
      json(res, 200, { meta: {}, data: { products: [{ sku: 'SKU02LW', name: 'Mug', size: 'L', colour: 'White', unit_price_cents: 1295, available_quantity: 100 }] } });
      return;
    }
    if (req.method === 'POST' && req.url === '/api/reservations') {
      const { data } = JSON.parse(await readBody(req)) as { data: { lines: { line_number: number }[] } };
      json(res, 201, { meta: {}, data: { reservations: data.lines.map((line) => ({ ...line, reservation_ref: `RES-00000${line.line_number}` })) } });
      return;
    }
    json(res, 404, { meta: {}, error: { code: 'NOT_FOUND', message: 'Not found' } });
  });
  return new Promise((resolve) => server.listen(0, () => resolve(server)));
}

const url = (server: Server) => `http://localhost:${(server.address() as AddressInfo).port}/api`;

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'webshop-outbox-'));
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

  const [printing, controlTower, warehouse] = await Promise.all([startPartner(), startPartner(), startWarehouse()]);
  servers = [printing, controlTower, warehouse];
  process.env.PRINTING_URL = url(printing);
  process.env.CONTROLTOWER_URL = url(controlTower);
  process.env.WAREHOUSE_URL = url(warehouse);
});

beforeEach(async () => {
  await prisma.outboxMessage.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.user.deleteMany();
  partners.up = false;
  partners.delayMs = 0;
  partners.received = [];
  vi.spyOn(console, 'error').mockImplementation(() => {}); // "not delivered; will retry" is expected here
});

afterAll(async () => {
  await prisma.$disconnect();
  servers.forEach((server) => server.close());
  rmSync(directory, { recursive: true, force: true });
  delete process.env.PRINTING_URL;
  delete process.env.CONTROLTOWER_URL;
  delete process.env.WAREHOUSE_URL;
});

// Stores an unsent message for the control tower, like OrderService does
async function storeMessage(messageId: string) {
  return prisma.outboxMessage.create({
    data: {
      target: 'controltower',
      messageType: 'rejected_demand',
      payload: JSON.stringify({ meta: { message_id: messageId, message_type: 'rejected_demand' }, data: {} }),
    },
  });
}

async function placeOrder() {
  const user = await prisma.user.create({
    data: { email: 'fiona@example.com', passwordHash: 'x', firstName: 'Fiona', lastName: 'de Vries', accountType: 'personal' },
  });
  return new OrderService().placeOrder(
    {
      lines: [{ sku: 'SKU02LW', quantity: 1 }],
      delivery_address: { recipient_name: 'Fiona de Vries', street: 'Edisonweg', house_number: '4', postal_code: '4382 NW', city: 'Vlissingen', country: 'NL' },
    },
    {
      id: user.id, email: user.email, firstName: 'Fiona', lastName: 'de Vries', accountType: 'personal', companyName: null,
      street: null, houseNumber: null, postalCode: null, city: null, country: null,
    },
  );
}

describe('the outbox when printing and the control tower are down (US-WS-15)', () => {
  it('keeps the order and its messages, and delivers each message once when the partners are back', async () => {
    const result = await placeOrder();

    // The order is placed although nobody received anything
    expect(result.order.orderNumber).toMatch(/^ORD-\d{4}-\d{6}$/);
    expect(result.deliveries.every((d) => !d.delivered)).toBe(true);
    const saved = await prisma.outboxMessage.findMany({ orderBy: { id: 'asc' } });
    expect(saved.map((m) => [m.messageType, m.sentAt, m.attempts])).toEqual([
      ['create_print_job', null, 1],
      ['order_created', null, 1],
    ]);

    // Still down: the retry tries again and keeps the messages
    const outbox = new OutboxService();
    await outbox.deliverPending();
    expect(partners.received).toEqual([]);
    expect((await prisma.outboxMessage.findMany()).map((m) => m.attempts)).toEqual([2, 2]);

    // Back up: every message arrives, with the message_id it was stored with
    partners.up = true;
    await outbox.deliverPending();
    const ids = saved.map((m) => (JSON.parse(m.payload) as { meta: { message_id: string } }).meta.message_id);
    expect(partners.received).toEqual(ids);
    expect((await prisma.outboxMessage.findMany()).every((m) => m.sentAt !== null)).toBe(true);

    // A received message is never sent again
    await outbox.deliverPending();
    expect(partners.received).toEqual(ids);
  });
});

describe('a message that is being sent is never sent a second time (US-WS-15)', () => {
  it('when the retry timer and a new order send the same message at the same moment', async () => {
    partners.up = true;
    partners.delayMs = 100; // a slow partner, so both senders overlap
    const first = await storeMessage('11111111-1111-4111-8111-111111111111');
    const second = await storeMessage('22222222-2222-4222-8222-222222222222');

    // The retry timer picks up both messages; while it sends the first, a new order sends the second
    const outbox = new OutboxService();
    await Promise.all([outbox.deliverPending(), outbox.deliver([second])]);

    expect(partners.received.sort()).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
    ]);
    expect((await prisma.outboxMessage.findUniqueOrThrow({ where: { id: first.id } })).sentAt).not.toBeNull();
  });

  it('when two web shop processes retry at the same moment', async () => {
    partners.up = true;
    partners.delayMs = 50;
    await storeMessage('33333333-3333-4333-8333-333333333333');

    await Promise.all([new OutboxService().deliverPending(), new OutboxService().deliverPending()]);

    expect(partners.received).toEqual(['33333333-3333-4333-8333-333333333333']);
  });

  it('a message left half-sent by a web shop that stopped is sent again once its claim has run out', async () => {
    partners.up = true;
    const message = await storeMessage('44444444-4444-4444-8444-444444444444');
    // Another process claimed it a minute ago and then stopped before it finished
    await prisma.outboxMessage.update({ where: { id: message.id }, data: { claimedUntil: new Date(Date.now() - 60_000) } });

    await new OutboxService().deliverPending();

    expect(partners.received).toEqual(['44444444-4444-4444-8444-444444444444']);
  });

  it('a message claimed by another process right now is left alone', async () => {
    partners.up = true;
    const message = await storeMessage('55555555-5555-4555-8555-555555555555');
    await prisma.outboxMessage.update({ where: { id: message.id }, data: { claimedUntil: new Date(Date.now() + 60_000) } });

    await new OutboxService().deliverPending();

    expect(partners.received).toEqual([]);
  });
});
