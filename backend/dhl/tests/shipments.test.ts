import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const { getShipments } = vi.hoisted(() => ({ getShipments: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ shipmentService: { getShipments } }));

import { app } from '../src/app.js';

const sampleShipment = {
  id: 1,
  shipmentId: 'SHP-000312',
  orderNumber: 'ORD-2026-000123',
  status: 'in_transit',
  eta: new Date('2026-12-01T16:00:00Z'),
  updatedAt: new Date('2026-11-28T09:12:00Z'),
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
  getShipments.mockReset();
});

describe('GET /api/shipments', () => {
  it('returns shipments in the meta/data format', async () => {
    getShipments.mockResolvedValue([sampleShipment]);

    const res = await fetch(`${baseUrl}/api/shipments`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.meta.source).toBe('dhl');
    expect(body.meta.message_type).toBe('shipment_list');
    expect(body.meta.version).toBe(1);
    expect(body.data.shipments).toEqual([
      {
        shipment_id: 'SHP-000312',
        order_number: 'ORD-2026-000123',
        status: 'in_transit',
        eta: '2026-12-01T16:00:00.000Z',
        updated_at: '2026-11-28T09:12:00.000Z',
      },
    ]);
  });

  it('passes order_number filter to the service', async () => {
    getShipments.mockResolvedValue([]);

    const res = await fetch(`${baseUrl}/api/shipments?order_number=ORD-2026-000123`);

    expect(res.status).toBe(200);
    expect(getShipments).toHaveBeenCalledWith('ORD-2026-000123');
  });

  it('returns 400 VALIDATION_ERROR for an invalid order_number', async () => {
    const res = await fetch(`${baseUrl}/api/shipments?order_number=bad-id`);
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details[0].field).toBe('order_number');
    expect(getShipments).not.toHaveBeenCalled();
  });
});
