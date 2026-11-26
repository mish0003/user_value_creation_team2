import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { listOrders, openDatabase } from '../src/database.js';

function insertOrder(database: DatabaseSync, number = 'ORD-2026-000123') {
  database.prepare(`
    INSERT INTO orders VALUES (?, 'B2B', 'in_transit', '["failed_delivery"]',
      '2026-11-30', '2026-11-27T14:05:00Z', 'dhl')
  `).run(number);
}

describe('Control Tower API', () => {
  let database: DatabaseSync;
  beforeEach(() => { database = openDatabase(':memory:'); });
  afterEach(() => { if (database.isOpen) database.close(); });

  it('identifies the service at the shared health endpoint', async () => {
    const response = await request(createApp(database)).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', service: 'controltower' });
  });

  it('returns an empty order list with contract version 1 metadata', async () => {
    const response = await request(createApp(database)).get('/api/orders');
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ orders: [] });
    expect(response.body.meta).toMatchObject({ source: 'controltower', message_type: 'order_list', version: 1 });
    expect(response.body.meta.message_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Date(response.body.meta.sent_at).toISOString()).toBe(response.body.meta.sent_at);
  });

  it('returns the exact overview fields and decoded exception array from SQLite', async () => {
    insertOrder(database);
    const response = await request(createApp(database)).get('/api/orders');
    expect(response.status).toBe(200);
    expect(response.body.data.orders).toEqual([{
      order_number: 'ORD-2026-000123', customer_type: 'B2B', status: 'in_transit',
      open_exceptions: ['failed_delivery'], promised_delivery_date: '2026-11-30',
      last_update_at: '2026-11-27T14:05:00Z', responsible_partner: 'dhl'
    }]);
  });

  it('uses a stable order when two records have the same update timestamp', () => {
    insertOrder(database, 'ORD-2026-000124');
    insertOrder(database, 'ORD-2026-000123');
    expect(listOrders(database).map((order) => order.order_number))
      .toEqual(['ORD-2026-000123', 'ORD-2026-000124']);
  });

  it('returns a safe contract error if storage is unavailable', async () => {
    database.close();
    const response = await request(createApp(database)).get('/api/orders');
    expect(response.status).toBe(500);
    expect(response.body.error).toEqual({ code: 'INTERNAL_ERROR', message: 'Unable to process the request', details: [] });
    expect(response.body).not.toHaveProperty('data');
    expect(response.body.meta.message_type).toBe('error');
  });

  it('returns a contract error for malformed JSON', async () => {
    const response = await request(createApp(database)).post('/api/events')
      .set('Content-Type', 'application/json').send('{invalid');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns a contract error for an unimplemented route', async () => {
    const response = await request(createApp(database)).get('/api/missing');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});

it('persists data across service restarts', () => {
  const directory = mkdtempSync(join(tmpdir(), 'controltower-'));
  const path = join(directory, 'nested', 'orders.sqlite');
  let database = openDatabase(path);
  try {
    insertOrder(database);
    database.close();
    database = openDatabase(path);
    expect(listOrders(database)[0]?.order_number).toBe('ORD-2026-000123');
  } finally {
    if (database.isOpen) database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
