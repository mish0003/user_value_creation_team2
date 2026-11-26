import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the real service with a fake one, so the test does not need the SQLite database.
// vi.hoisted makes the fake function exist before vi.mock runs.
const { getOrders } = vi.hoisted(() => ({ getOrders: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ orderService: { getOrders } }));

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
