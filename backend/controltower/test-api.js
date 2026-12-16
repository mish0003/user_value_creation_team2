#!/usr/bin/env node

/**
 * CONTROL TOWER API SMOKE TEST
 *
 * Run the server first: npm run dev
 * Then run: npm run test:api
 *
 * Targets http://localhost:$PORT (default 3006), or BASE_URL if set.
 */

import 'dotenv/config';
import { randomUUID } from 'node:crypto';

const BASE = process.env.BASE_URL || `http://localhost:${process.env.PORT || 3006}`;

async function request(method, path, { body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

// A fresh order number per run (900000+), so the smoke test never touches the demo orders
const ORDER = `ORD-2026-${String(900000 + Math.floor(Math.random() * 99999)).padStart(6, '0')}`;

function event(type, source, data) {
  return { meta: { message_id: randomUUID(), message_type: type, source, sent_at: new Date().toISOString(), version: 1 }, data };
}

const orderCreated = event('order_created', 'webshop', {
  order_number: ORDER, customer_type: 'B2C',
  lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 1, unit_price_cents: 1295 }],
  delivery_address: { recipient_name: 'Smoke Test', street: 'Edisonweg', house_number: '4', postal_code: '4382 NW', city: 'Vlissingen', country: 'NL' },
  required_delivery_date: '2026-12-31', promised_delivery_date: '2026-12-31',
});
let firstEventId;

const tests = [
  { name: 'Health check', expect: 200, fn: () => request('GET', '/health') },
  {
    name: 'List orders', expect: 200,
    fn: () => request('GET', '/api/orders'),
    check: (res) => Array.isArray(res.data?.data?.orders) && res.data.meta?.source === 'controltower',
  },
  {
    name: `Receive order_created for ${ORDER}`, expect: 202,
    fn: () => request('POST', '/api/events', { body: orderCreated }),
    check: (res) => { firstEventId = res.data?.data?.event_id; return Number.isInteger(firstEventId); },
  },
  {
    name: 'Same message_id again is ignored (202, same event_id)', expect: 202,
    fn: () => request('POST', '/api/events', { body: orderCreated }),
    check: (res) => res.data?.data?.event_id === firstEventId && res.data.data.duplicate === true,
  },
  {
    name: 'Receive sent_to_print', expect: 202,
    fn: () => request('POST', '/api/events', { body: event('sent_to_print', 'warehouse', { order_number: ORDER }) }),
  },
  {
    name: 'Order status is now sent_to_print, printing responsible', expect: 200,
    fn: () => request('GET', '/api/orders'),
    check: (res) => {
      const order = res.data?.data?.orders?.find((o) => o.order_number === ORDER);
      return order?.status === 'sent_to_print' && order.responsible_partner === 'printing';
    },
  },
  {
    name: 'Unknown event type is rejected', expect: 400,
    fn: () => request('POST', '/api/events', { body: event('teleported', 'dhl', { order_number: ORDER }) }),
    check: (res) => res.data?.error?.code === 'VALIDATION_ERROR',
  },
  {
    name: 'Feed filtered by order_number shows both events, newest first', expect: 200,
    fn: () => request('GET', `/api/events?order_number=${ORDER}`),
    check: (res) => {
      const types = res.data?.data?.events?.map((e) => e.meta.message_type);
      return JSON.stringify(types) === JSON.stringify(['sent_to_print', 'order_created']);
    },
  },
];

async function runTests() {
  console.log('\nCONTROL TOWER API SMOKE TEST\n');
  console.log(`Target: ${BASE}\n`);

  let failed = 0;
  for (const test of tests) {
    try {
      const result = await test.fn();
      const ok = result.status === test.expect && (test.check?.(result) ?? true);
      if (!ok) failed++;
      console.log(`${ok ? 'OK  ' : 'FAIL'} ${test.name} (got ${result.status}, expected ${test.expect})`);
      if (!ok) console.log(`     ${JSON.stringify(result.data)}`);
    } catch (error) {
      console.log(`\nConnection error: ${error.cause?.code || error.message}`);
      console.log(`Make sure the server is running at ${BASE} (npm run dev)\n`);
      process.exit(1);
    }
  }

  console.log(`\n${tests.length - failed}/${tests.length} passed\n`);
  process.exit(failed ? 1 : 0);
}

runTests();
