import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the real service with a fake one, so the test does not need the SQLite database.
// vi.hoisted makes the fake function exist before vi.mock runs.
const { getOrders, placeOrder } = vi.hoisted(() => ({ getOrders: vi.fn(), placeOrder: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ orderService: { getOrders, placeOrder } }));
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

beforeEach(() => {
  getOrders.mockReset();
  placeOrder.mockReset();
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

describe('POST /api/orders', () => {
  const address = {
    recipient_name: 'Fiona de Vries', street: 'Edisonweg', house_number: '4',
    postal_code: '4382 NW', city: 'Vlissingen', country: 'nl',
  };

  function post(body: unknown) {
    return fetch(`${baseUrl}/api/orders`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  }

  it('places the order and returns 201 with the order and the message status', async () => {
    const deliveries = [
      { target: 'printing', message_type: 'create_print_job', delivered: false, error: 'HTTP 404' },
      { target: 'controltower', message_type: 'order_created', delivered: true, error: null },
    ];
    placeOrder.mockResolvedValue({ order: { ...fakeOrder, orderNumber: 'ORD-2026-000104' }, deliveries });

    const response = await post({ sku: 'SKU02LW', quantity: 2, delivery_address: address });
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.meta.message_type).toBe('order_placed');
    expect(body.data.order.order_number).toBe('ORD-2026-000104');
    expect(body.data.messages).toEqual(deliveries);
    // The country code is cleaned up before it reaches the service
    expect(placeOrder).toHaveBeenCalledWith({ sku: 'SKU02LW', quantity: 2, delivery_address: { ...address, country: 'NL' } });
  });

  it('returns 400 VALIDATION_ERROR listing the wrong fields', async () => {
    const response = await post({ sku: '', quantity: 0, delivery_address: { ...address, city: ' ' } });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.details.map((d: { field: string }) => d.field).sort()).toEqual(['delivery_address.city', 'quantity', 'sku']);
    expect(placeOrder).not.toHaveBeenCalled();
  });

  it('passes 409 INSUFFICIENT_STOCK on with the available quantity', async () => {
    const details = [{ sku: 'SKU02LW', requested: 5, available: 3 }];
    placeOrder.mockRejectedValue(new AppError(409, 'INSUFFICIENT_STOCK', 'Not enough stock for SKU02LW', details));

    const response = await post({ sku: 'SKU02LW', quantity: 5, delivery_address: address });
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error).toEqual({ code: 'INSUFFICIENT_STOCK', message: 'Not enough stock for SKU02LW', details });
  });

  it('returns 502 when the warehouse is down', async () => {
    placeOrder.mockRejectedValue(new AppError(502, 'WAREHOUSE_UNAVAILABLE', 'The warehouse could not be reached'));
    const response = await post({ sku: 'SKU02LW', quantity: 1, delivery_address: address });
    expect(response.status).toBe(502);
    expect((await response.json()).error.code).toBe('WAREHOUSE_UNAVAILABLE');
  });
});
