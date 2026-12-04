#!/usr/bin/env node

/**
 * WEB SHOP API SMOKE TEST
 *
 * Run the server first: npm run dev
 * Then run: npm run test:api
 *
 * Targets http://localhost:$PORT (default 3001), or BASE_URL if set.
 */

import 'dotenv/config';

const BASE = process.env.BASE_URL || `http://localhost:${process.env.PORT || 3001}`;

// Unique per run, so registering never collides with an earlier run
const email = `smoke-${Date.now()}@example.com`;
const password = 'supersecret1';
let token;

async function request(method, path, { body, token } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

const tests = [
  { name: 'Health check', expect: 200, fn: () => request('GET', '/health') },
  {
    name: 'List orders', expect: 200,
    fn: () => request('GET', '/api/orders'),
    check: (res) => res.data?.meta?.source === 'webshop' && Array.isArray(res.data?.data?.orders),
  },
  {
    name: 'One order by order_number', expect: 200,
    fn: () => request('GET', '/api/orders?order_number=ORD-2026-000101'),
    check: (res) => res.data?.data?.orders?.every((o) => o.order_number === 'ORD-2026-000101'),
  },
  {
    name: 'Wrong order_number gives VALIDATION_ERROR', expect: 400,
    fn: () => request('GET', '/api/orders?order_number=hello'),
    check: (res) => res.data?.error?.code === 'VALIDATION_ERROR',
  },
  {
    name: 'Register a business account', expect: 201,
    fn: () => request('POST', '/api/auth/register', {
      body: { first_name: 'Smoke', last_name: 'Test', email, password, account_type: 'business', company_name: 'Smoke BV' },
    }),
    check: (res) => res.data?.data?.customer?.customer_type === 'B2B' && typeof res.data?.data?.token === 'string',
  },
  {
    name: 'Same email again gives DUPLICATE', expect: 409,
    fn: () => request('POST', '/api/auth/register', {
      body: { first_name: 'Smoke', last_name: 'Test', email: email.toUpperCase(), password, account_type: 'personal' },
    }),
  },
  {
    name: 'Business account without company name', expect: 400,
    fn: () => request('POST', '/api/auth/register', {
      body: { first_name: 'Smoke', last_name: 'Test', email: `x-${email}`, password, account_type: 'business' },
    }),
  },
  {
    name: 'Log in', expect: 200,
    fn: () => request('POST', '/api/auth/login', { body: { email, password } }),
    after: (res) => { token = res.data?.data?.token; },
  },
  {
    name: 'Wrong password gives the general error', expect: 401,
    fn: () => request('POST', '/api/auth/login', { body: { email, password: 'wrong-password' } }),
    check: (res) => res.data?.error?.code === 'INVALID_CREDENTIALS',
  },
  { name: 'Who is logged in', expect: 200, fn: () => request('GET', '/api/auth/me', { token }) },
  {
    name: 'Placing an order without login gives 401', expect: 401,
    fn: () => request('POST', '/api/orders', { body: { lines: [{ sku: 'SKU02LW', quantity: 1 }] } }),
  },
  {
    name: 'Delivery dates', expect: 200,
    fn: () => request('GET', '/api/orders/delivery-dates'),
    check: (res) => /^\d{4}-\d{2}-\d{2}$/.test(res.data?.data?.promised_delivery_date ?? ''),
  },
  {
    name: 'Review needs at least one line', expect: 400,
    fn: () => request('POST', '/api/orders/review', { body: { lines: [] }, token }),
  },
  { name: 'Log out', expect: 204, fn: () => request('POST', '/api/auth/logout', { token }) },
  { name: 'Token no longer works after logout', expect: 401, fn: () => request('GET', '/api/auth/me', { token }) },
];

async function runTests() {
  console.log('\nWEB SHOP API SMOKE TEST\n');
  console.log(`Target: ${BASE}\n`);

  let failed = 0;
  for (const test of tests) {
    try {
      const result = await test.fn();
      const ok = result.status === test.expect && (test.check?.(result) ?? true);
      if (!ok) failed++;
      console.log(`${ok ? 'OK  ' : 'FAIL'} ${test.name} (got ${result.status}, expected ${test.expect})`);
      if (!ok) console.log(`     ${JSON.stringify(result.data)}`);
      test.after?.(result);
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
