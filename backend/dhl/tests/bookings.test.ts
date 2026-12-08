import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const { createBooking } = vi.hoisted(() => ({ createBooking: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ shipmentService: { createBooking } }));

import { app } from '../src/app.js';

const validAddress = {
  recipient_name: 'Fiona de Vries',
  street: 'Edisonweg',
  house_number: '4',
  postal_code: '4382 NW',
  city: 'Vlissingen',
  country: 'NL',
};

let server: Server;
let baseUrl: string;

beforeAll(() => {
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://localhost:${port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  createBooking.mockReset();
});

describe('POST /api/bookings', () => {
  it('creates a booking and returns 201 with shipment_id, leg and booked status', async () => {
    createBooking.mockResolvedValue({
      shipmentId: 'SHP-000312',
      leg: 'print_to_customer',
      status: 'booked',
    });

    const res = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        meta: {
          message_id: 'b3f1c2e4-7a9d-4c1e-9f0a-2d6e8b5c4a11',
          message_type: 'create_booking',
          source: 'printing',
          sent_at: '2026-11-27T14:05:00Z',
          version: 1,
        },
        data: {
          order_number: 'ORD-2026-000123',
          product_type: 'Mug',
          size: 'L',
          weight_kg: 0.8,
          pickup_address: validAddress,
          delivery_address: validAddress,
        },
      }),
    });
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.meta.source).toBe('dhl');
    expect(body.data).toEqual({
      shipment_id: 'SHP-000312',
      leg: 'print_to_customer',
      status: 'booked',
    });
  });

  it('accepts a PO number and leg for hk_to_warehouse bookings', async () => {
    createBooking.mockResolvedValue({
      shipmentId: 'SHP-000313',
      leg: 'hk_to_warehouse',
      status: 'booked',
    });

    const res = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: {
          order_number: 'PO-2026-000045',
          leg: 'hk_to_warehouse',
          product_type: 'Mug (bulk)',
          size: 'L',
          weight_kg: 40,
          pickup_address: validAddress,
          delivery_address: validAddress,
        },
      }),
    });
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.data).toEqual({
      shipment_id: 'SHP-000313',
      leg: 'hk_to_warehouse',
      status: 'booked',
    });
    expect(createBooking).toHaveBeenCalledWith(
      expect.objectContaining({
        orderNumber: 'PO-2026-000045',
        leg: 'hk_to_warehouse',
      }),
    );
  });

  it('returns 400 VALIDATION_ERROR when required fields are missing', async () => {
    const res = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { order_number: 'ORD-2026-000123' } }),
    });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(createBooking).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR when order_number or weight_kg is invalid', async () => {
    const res = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: {
          order_number: 'INVALID-123',
          product_type: 'Mug',
          size: 'L',
          weight_kg: -2,
          pickup_address: validAddress,
          delivery_address: validAddress,
        },
      }),
    });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(createBooking).not.toHaveBeenCalled();
  });
});
