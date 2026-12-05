import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the real service with a fake one, so the test does not need the SQLite database.
// vi.hoisted makes the fake function exist before vi.mock runs.
// The fake auth service knows one session: "fiona-session" belongs to Fiona (user 1).
// The JWTs are real: vitest.config.ts sets JWT_SECRET=test-secret.
const { getOrders, placeOrder, reviewOrder, getDeliveryDates, findCustomerBySession } = vi.hoisted(() => ({
  getOrders: vi.fn(), placeOrder: vi.fn(), reviewOrder: vi.fn(), getDeliveryDates: vi.fn(), findCustomerBySession: vi.fn(),
}));
vi.mock('../src/services/index.js', () => ({
  orderService: { getOrders, placeOrder, reviewOrder, getDeliveryDates },
  authService: { findCustomerBySession },
}));
import { signToken } from '../src/lib/token.js';
import { AppError } from '../src/lib/errors.js';

import { app } from '../src/app.js';

// One fake order with its lines, shaped like a row from the database
const fakeOrder = {
  orderNumber: 'ORD-2026-000101',
  customerType: 'B2C',
  recipientName: 'Fiona de Vries',
  city: 'Vlissingen',
  requiredDeliveryDate: '2026-12-02',
  promisedDeliveryDate: '2026-12-02',
  createdAt: new Date('2026-11-25T10:00:00Z'),
  items: [{ lineNumber: 1, sku: 'SKU02LW', quantity: 2, unitPriceCents: 1295 }],
};

let server: Server;
let baseUrl: string;

// Start the app on a free port (0 = let the computer choose), so the test never clashes with port 3001
beforeAll(() => {
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://localhost:${port}`;
});

afterAll(() => {
  server.close();
});

const fiona = { id: 1, email: 'fiona@example.com', firstName: 'Fiona', lastName: 'de Vries', accountType: 'personal', companyName: null };

beforeEach(() => {
  getOrders.mockReset();
  placeOrder.mockReset();
  reviewOrder.mockReset();
  getDeliveryDates.mockReset();
  findCustomerBySession.mockReset();
  findCustomerBySession.mockImplementation((sessionId: string, userId: number) =>
    Promise.resolve(sessionId === 'fiona-session' && userId === 1 ? fiona : null));
});

describe('GET /api/orders', () => {
  it('returns the orders in the meta/data format from contracts.md', async () => {
    getOrders.mockResolvedValue([fakeOrder]);

    const response = await fetch(`${baseUrl}/api/orders`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meta.source).toBe('webshop');
    expect(body.meta.message_type).toBe('order_list');
    expect(body.meta.version).toBe(1);
    expect(body.data.orders).toEqual([
      {
        order_number: 'ORD-2026-000101',
        customer_type: 'B2C',
        recipient_name: 'Fiona de Vries',
        city: 'Vlissingen',
        required_delivery_date: '2026-12-02',
        promised_delivery_date: '2026-12-02',
        created_at: '2026-11-25T10:00:00.000Z',
        lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 2, unit_price_cents: 1295 }],
      },
    ]);
  });

  it('passes the order_number filter to the service', async () => {
    getOrders.mockResolvedValue([]);

    const response = await fetch(`${baseUrl}/api/orders?order_number=ORD-2026-000101`);

    expect(response.status).toBe(200);
    expect(getOrders).toHaveBeenCalledWith('ORD-2026-000101');
  });

  it('returns 400 VALIDATION_ERROR for a wrong order_number', async () => {
    const response = await fetch(`${baseUrl}/api/orders?order_number=hello`);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.meta.message_type).toBe('error');
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details[0].field).toBe('order_number');
    // The database must not be asked for a wrong order number
    expect(getOrders).not.toHaveBeenCalled();
  });
});

const address = {
  recipient_name: 'Fiona de Vries', street: 'Edisonweg', house_number: '4',
  postal_code: '4382 NW', city: 'Vlissingen', country: 'nl',
};
const lines = [{ sku: 'SKU02LW', quantity: 2 }, { sku: 'SKU07MB', quantity: 1 }];

describe('POST /api/orders', () => {
  const fionaToken = signToken(1, 'personal', 'fiona-session').token;

  function post(body: unknown, token: string | null = fionaToken) {
    return fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  }

  it('returns 401 without a login and places nothing (US-WS-02)', async () => {
    const response = await post({ lines, delivery_address: address }, null);
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.meta.message_type).toBe('error');
    expect(body.error.code).toBe('TOKEN_MISSING_OR_INVALID');
    expect(placeOrder).not.toHaveBeenCalled();
  });

  it('returns 401 for a forged or logged-out token', async () => {
    const loggedOut = signToken(1, 'personal', 'logged-out-session').token;
    for (const token of ['not-a-jwt', loggedOut]) {
      const response = await post({ lines, delivery_address: address }, token);
      expect(response.status).toBe(401);
    }
    expect(placeOrder).not.toHaveBeenCalled();
  });

  it('places the order and returns 201 with the order and the message status', async () => {
    const deliveries = [
      { target: 'printing', message_type: 'create_print_job', delivered: false, error: 'HTTP 404' },
      { target: 'controltower', message_type: 'order_created', delivered: true, error: null },
    ];
    placeOrder.mockResolvedValue({ order: { ...fakeOrder, orderNumber: 'ORD-2026-000104' }, deliveries });

    const response = await post({ lines, delivery_address: address });
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.meta.message_type).toBe('order_placed');
    expect(body.data.order.order_number).toBe('ORD-2026-000104');
    expect(body.data.messages).toEqual(deliveries);
    // The country code is cleaned up before it reaches the service
    // The order is placed for the logged-in customer
    expect(placeOrder).toHaveBeenCalledWith({ lines, delivery_address: { ...address, country: 'NL' } }, fiona);
  });

  it('returns 400 VALIDATION_ERROR listing the wrong fields', async () => {
    const response = await post({ lines: [{ sku: '', quantity: 0 }, { sku: 'SKU02LW', quantity: 1.5 }], delivery_address: { ...address, city: ' ' } });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.details.map((d: { field: string }) => d.field).sort())
      .toEqual(['delivery_address.city', 'lines.0.quantity', 'lines.0.sku', 'lines.1.quantity']);
    expect(placeOrder).not.toHaveBeenCalled();
  });

  it('needs at least one order line and a delivery address (US-WS-04)', async () => {
    const response = await post({ lines: [] });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.details).toEqual(expect.arrayContaining([
      { field: 'lines', message: 'Add at least one product' },
      expect.objectContaining({ field: 'delivery_address' }),
    ]));
    expect(placeOrder).not.toHaveBeenCalled();
  });

  it('accepts a quantity above 1000 here: the limit depends on the account type and is checked in the service', async () => {
    placeOrder.mockResolvedValue({ order: fakeOrder, deliveries: [] });
    const response = await post({ lines: [{ sku: 'SKU02LW', quantity: 2500 }], delivery_address: address });
    expect(response.status).toBe(201);
  });

  it('passes 409 INSUFFICIENT_STOCK on with the available quantity', async () => {
    const details = [{ sku: 'SKU02LW', requested: 5, available: 3 }];
    placeOrder.mockRejectedValue(new AppError(409, 'INSUFFICIENT_STOCK', 'No longer available', details));

    const response = await post({ lines, delivery_address: address });
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error).toEqual({ code: 'INSUFFICIENT_STOCK', message: 'No longer available', details });
  });

  it('returns 502 when the warehouse is down', async () => {
    placeOrder.mockRejectedValue(new AppError(502, 'WAREHOUSE_UNAVAILABLE', 'The warehouse could not be reached'));
    const response = await post({ lines, delivery_address: address });
    expect(response.status).toBe(502);
    expect((await response.json()).error.code).toBe('WAREHOUSE_UNAVAILABLE');
  });
});

describe('POST /api/orders/review (US-WS-07, US-WS-08)', () => {
  const fionaToken = signToken(1, 'personal', 'fiona-session').token;
  const mug = { sku: 'SKU02LW', name: 'Mug', size: 'L', colour: 'White', unit_price_cents: 1295, available_quantity: 40 };
  const shirt = { sku: 'SKU07MB', name: 'T-shirt', size: 'M', colour: 'Black', unit_price_cents: 1995, available_quantity: 5 };

  function review(body: unknown, token: string | null = fionaToken) {
    return fetch(`${baseUrl}/api/orders/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  }

  it('returns the summary with every line, the total and both delivery dates', async () => {
    reviewOrder.mockResolvedValue({
      customerType: 'B2C', promisedDeliveryDate: '2026-12-04', requiredDeliveryDate: '2026-12-10',
      lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 2, product: mug }, { line_number: 2, sku: 'SKU07MB', quantity: 1, product: shirt }],
    });

    const response = await review({ lines, delivery_address: address, required_delivery_date: '2026-12-10' });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meta.message_type).toBe('order_review');
    expect(body.data).toEqual({
      customer_type: 'B2C',
      lines: [
        { line_number: 1, sku: 'SKU02LW', name: 'Mug', size: 'L', colour: 'White', quantity: 2, unit_price_cents: 1295, line_total_cents: 2590 },
        { line_number: 2, sku: 'SKU07MB', name: 'T-shirt', size: 'M', colour: 'Black', quantity: 1, unit_price_cents: 1995, line_total_cents: 1995 },
      ],
      total_cents: 4585,
      delivery_address: { ...address, country: 'NL' },
      promised_delivery_date: '2026-12-04',
      required_delivery_date: '2026-12-10',
    });
  });

  it('passes 409 INSUFFICIENT_STOCK on with the available quantity per product', async () => {
    const details = [{ sku: 'SKU07MB', requested: 8, available: 5 }];
    reviewOrder.mockRejectedValue(new AppError(409, 'INSUFFICIENT_STOCK', 'There is not enough stock for your order', details));

    const response = await review({ lines, delivery_address: address });
    expect(response.status).toBe(409);
    expect((await response.json()).error.details).toEqual(details);
  });

  it('needs a login', async () => {
    const response = await review({ lines, delivery_address: address }, null);
    expect(response.status).toBe(401);
    expect(reviewOrder).not.toHaveBeenCalled();
  });
});

describe('GET /api/orders/delivery-dates (US-WS-07)', () => {
  it('returns the promised date for an order placed today, also as the earliest required date', async () => {
    getDeliveryDates.mockReturnValue({ promisedDeliveryDate: '2026-12-11', earliestRequiredDeliveryDate: '2026-12-11' });

    const response = await fetch(`${baseUrl}/api/orders/delivery-dates`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toEqual({ promised_delivery_date: '2026-12-11', earliest_required_delivery_date: '2026-12-11' });
  });
});
