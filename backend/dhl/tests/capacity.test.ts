import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const { getActiveShortages, reportCapacityShortage, endCapacityShortage } = vi.hoisted(() => ({
  getActiveShortages: vi.fn(),
  reportCapacityShortage: vi.fn(),
  endCapacityShortage: vi.fn(),
}));
const { sendControlTowerEvent } = vi.hoisted(() => ({
  sendControlTowerEvent: vi.fn(),
}));

vi.mock('../src/services/index.js', () => ({
  shipmentService: { getActiveShortages, reportCapacityShortage, endCapacityShortage },
}));
vi.mock('../src/lib/controlTower.js', () => ({
  sendControlTowerEvent,
}));

import { app } from '../src/app.js';
import { ConflictError } from '../src/middleware/errorHandling.js';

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
  getActiveShortages.mockReset();
  reportCapacityShortage.mockReset();
  endCapacityShortage.mockReset();
  sendControlTowerEvent.mockReset();
});

describe('GET /api/capacity/shortages', () => {
  it('returns active capacity shortages', async () => {
    getActiveShortages.mockResolvedValue([
      {
        capacity_date: '2026-11-28',
        reason: 'Vans available, no drivers',
        affected_shipments: [
          { shipment_id: 'SHP-000301', order_number: 'ORD-2026-000101', status: 'booked' },
        ],
      },
    ]);

    const res = await fetch(`${baseUrl}/api/capacity/shortages`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.meta.message_type).toBe('capacity_shortage_list');
    expect(body.data.shortages).toHaveLength(1);
    expect(body.data.shortages[0].capacity_date).toBe('2026-11-28');
  });
});

describe('POST /api/capacity/shortage', () => {
  it('reports a capacity shortage and notifies the control tower', async () => {
    reportCapacityShortage.mockResolvedValue([
      { shipmentId: 'SHP-000301', orderNumber: 'ORD-2026-000101', status: 'booked' },
      { shipmentId: 'SHP-000302', orderNumber: 'ORD-2026-000102', status: 'in_transit' },
    ]);
    sendControlTowerEvent.mockResolvedValue({ sent: true });

    const res = await fetch(`${baseUrl}/api/capacity/shortage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        capacity_date: '2026-11-28',
        reason: 'Vans available, no drivers',
      }),
    });
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.meta.message_type).toBe('capacity_shortage_reported');
    expect(body.data.affected_shipments).toHaveLength(2);
    expect(body.data.control_tower_notified).toBe(true);
    expect(sendControlTowerEvent).toHaveBeenCalledWith('capacity_shortage', {
      capacity_date: '2026-11-28',
      reason: 'Vans available, no drivers',
      affected_order_numbers: ['ORD-2026-000101', 'ORD-2026-000102'],
      affected_shipment_ids: ['SHP-000301', 'SHP-000302'],
    });
  });

  it('returns 400 VALIDATION_ERROR when capacity_date has wrong format', async () => {
    const res = await fetch(`${baseUrl}/api/capacity/shortage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ capacity_date: '28-11-2026' }),
    });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(reportCapacityShortage).not.toHaveBeenCalled();
  });

  it('passes selected shipment_ids when provided', async () => {
    reportCapacityShortage.mockResolvedValue([
      { shipmentId: 'SHP-000301', orderNumber: 'ORD-2026-000101', status: 'booked' },
    ]);
    sendControlTowerEvent.mockResolvedValue({ sent: true });

    const res = await fetch(`${baseUrl}/api/capacity/shortage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        capacity_date: '2026-12-06',
        shipment_ids: ['SHP-000301'],
      }),
    });
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(reportCapacityShortage).toHaveBeenCalledWith(
      '2026-12-06',
      'Vans available, no drivers',
      ['SHP-000301'],
    );
    expect(body.data.affected_shipments).toHaveLength(1);
  });

  it('returns 409 when a shortage is already active for that date', async () => {
    reportCapacityShortage.mockRejectedValue(
      new ConflictError('A capacity shortage is already active for 2026-11-28'),
    );

    const res = await fetch(`${baseUrl}/api/capacity/shortage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ capacity_date: '2026-11-28' }),
    });
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error.code).toBe('CONFLICT');
    expect(sendControlTowerEvent).not.toHaveBeenCalled();
  });

  it('returns 404 when no open shipments exist for that date', async () => {
    reportCapacityShortage.mockResolvedValue([]);

    const res = await fetch(`${baseUrl}/api/capacity/shortage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ capacity_date: '2026-12-20' }),
    });
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(sendControlTowerEvent).not.toHaveBeenCalled();
  });
});

describe('POST /api/capacity/shortage/end', () => {
  it('ends an active capacity shortage, sets new ETAs, and notifies the control tower', async () => {
    const eta1 = new Date('2026-12-07T14:00:00Z');
    const eta2 = new Date('2026-12-07T14:00:00Z');
    endCapacityShortage.mockResolvedValue([
      { shipmentId: 'SHP-000301', orderNumber: 'ORD-2026-000101', status: 'booked', eta: eta1 },
      { shipmentId: 'SHP-000302', orderNumber: 'ORD-2026-000102', status: 'in_transit', eta: eta2 },
    ]);
    sendControlTowerEvent.mockResolvedValue({ sent: true });

    const res = await fetch(`${baseUrl}/api/capacity/shortage/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        capacity_date: '2026-11-28',
        new_eta: '2026-12-07T14:00:00Z',
      }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.meta.message_type).toBe('capacity_shortage_ended');
    expect(body.data.affected_shipments).toHaveLength(2);
    expect(body.data.affected_shipments[0].eta).toBe('2026-12-07T14:00:00.000Z');
    expect(body.data.control_tower_notified).toBe(true);
    expect(endCapacityShortage).toHaveBeenCalledWith('2026-11-28', eta1);
    expect(sendControlTowerEvent).toHaveBeenCalledWith('capacity_shortage_ended', {
      capacity_date: '2026-11-28',
      affected_order_numbers: ['ORD-2026-000101', 'ORD-2026-000102'],
      affected_shipment_ids: ['SHP-000301', 'SHP-000302'],
      updated_etas: [
        { shipment_id: 'SHP-000301', order_number: 'ORD-2026-000101', eta: '2026-12-07T14:00:00.000Z' },
        { shipment_id: 'SHP-000302', order_number: 'ORD-2026-000102', eta: '2026-12-07T14:00:00.000Z' },
      ],
    });
  });

  it('returns 400 VALIDATION_ERROR when capacity_date has wrong format', async () => {
    const res = await fetch(`${baseUrl}/api/capacity/shortage/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ capacity_date: 'invalid' }),
    });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(endCapacityShortage).not.toHaveBeenCalled();
  });

  it('returns 404 when no active shortage exists for that date', async () => {
    endCapacityShortage.mockResolvedValue([]);

    const res = await fetch(`${baseUrl}/api/capacity/shortage/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ capacity_date: '2026-12-20' }),
    });
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(sendControlTowerEvent).not.toHaveBeenCalled();
  });
});
