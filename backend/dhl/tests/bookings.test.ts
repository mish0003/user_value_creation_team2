import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const { createBooking } = vi.hoisted(() => ({ createBooking: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ shipmentService: { createBooking } }));

import { app } from '../src/app.js';
import {
  HK_SUPPLIER_ADDRESS,
  WAREHOUSE_ADDRESS,
  PRINT_SHOP_ADDRESS,
} from '../src/lib/addresses.js';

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

  it('accepts a PO number and leg for hk_to_warehouse bookings and defaults addresses', async () => {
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
        pickupAddress: HK_SUPPLIER_ADDRESS,
        deliveryAddress: WAREHOUSE_ADDRESS,
      }),
    );
  });

  it('defaults pickup and delivery addresses for warehouse_to_printing when omitted', async () => {
    createBooking.mockResolvedValue({
      shipmentId: 'SHP-000314',
      leg: 'warehouse_to_printing',
      status: 'booked',
    });

    const res = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: {
          order_number: 'ORD-2026-000124',
          leg: 'warehouse_to_printing',
          product_type: 'Mug',
          size: 'L',
          weight_kg: 0.8,
        },
      }),
    });

    expect(res.status).toBe(201);
    expect(createBooking).toHaveBeenCalledWith(
      expect.objectContaining({
        orderNumber: 'ORD-2026-000124',
        leg: 'warehouse_to_printing',
        pickupAddress: WAREHOUSE_ADDRESS,
        deliveryAddress: PRINT_SHOP_ADDRESS,
      }),
    );
  });

  it('defaults pickup_address for print_to_customer but still requires delivery_address', async () => {
    createBooking.mockResolvedValue({
      shipmentId: 'SHP-000315',
      leg: 'print_to_customer',
      status: 'booked',
    });

    const okRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: {
          order_number: 'ORD-2026-000125',
          product_type: 'Mug',
          size: 'L',
          weight_kg: 0.8,
          delivery_address: validAddress,
        },
      }),
    });

    expect(okRes.status).toBe(201);
    expect(createBooking).toHaveBeenCalledWith(
      expect.objectContaining({
        leg: 'print_to_customer',
        pickupAddress: PRINT_SHOP_ADDRESS,
        deliveryAddress: validAddress,
      }),
    );

    createBooking.mockReset();

    const missingDeliveryRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: {
          order_number: 'ORD-2026-000126',
          leg: 'print_to_customer',
          product_type: 'Mug',
          size: 'L',
          weight_kg: 0.8,
        },
      }),
    });
    const missingBody = await missingDeliveryRes.json();

    expect(missingDeliveryRes.status).toBe(400);
    expect(missingBody.error.code).toBe('VALIDATION_ERROR');
    expect(createBooking).not.toHaveBeenCalled();
  });

  it('uses explicit pickup_address and delivery_address when provided on non-customer legs', async () => {
    createBooking.mockResolvedValue({
      shipmentId: 'SHP-000316',
      leg: 'warehouse_to_printing',
      status: 'booked',
    });

    const res = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: {
          order_number: 'ORD-2026-000127',
          leg: 'warehouse_to_printing',
          product_type: 'Mug',
          size: 'L',
          weight_kg: 0.8,
          pickup_address: validAddress,
          delivery_address: validAddress,
        },
      }),
    });

    expect(res.status).toBe(201);
    expect(createBooking).toHaveBeenCalledWith(
      expect.objectContaining({
        pickupAddress: validAddress,
        deliveryAddress: validAddress,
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
