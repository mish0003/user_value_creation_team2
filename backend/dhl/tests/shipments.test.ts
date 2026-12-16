import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const { getShipments, getShipmentById, updateStatus, updateEta, deliver } = vi.hoisted(() => ({
  getShipments: vi.fn(),
  getShipmentById: vi.fn(),
  updateStatus: vi.fn(),
  updateEta: vi.fn(),
  deliver: vi.fn(),
}));

vi.mock('../src/services/index.js', () => ({
  shipmentService: { getShipments, getShipmentById, updateStatus, updateEta },
  outboxService: { deliverNow: deliver },
}));

import { app } from '../src/app.js';
import { ConflictError } from '../src/middleware/errorHandling.js';

const sampleShipment = {
  id: 1,
  shipmentId: 'SHP-000312',
  orderNumber: 'ORD-2026-000123',
  leg: 'print_to_customer',
  status: 'in_transit',
  eta: new Date('2026-12-01T16:00:00Z'),
  deliveredAt: null,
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
  getShipmentById.mockReset();
  updateStatus.mockReset();
  updateEta.mockReset();
  deliver.mockReset();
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
        leg: 'print_to_customer',
        status: 'in_transit',
        eta: '2026-12-01T16:00:00.000Z',
        updated_at: '2026-11-28T09:12:00.000Z',
      },
    ]);
  });

  it('passes order_number, leg, and status filters to the service', async () => {
    getShipments.mockResolvedValue([]);

    const res = await fetch(
      `${baseUrl}/api/shipments?order_number=PO-2026-000045&leg=hk_to_warehouse&status=in_transit`,
    );

    expect(res.status).toBe(200);
    expect(getShipments).toHaveBeenCalledWith('PO-2026-000045', 'hk_to_warehouse', 'in_transit');
  });

  it('returns 400 VALIDATION_ERROR for an invalid status filter', async () => {
    const res = await fetch(`${baseUrl}/api/shipments?status=invalid_status`);
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details[0].field).toBe('status');
    expect(getShipments).not.toHaveBeenCalled();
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

describe('GET /api/shipments/:shipmentId', () => {
  it('returns full shipment details with parsed addresses and logs', async () => {
    const address = {
      recipient_name: 'Fiona de Vries',
      street: 'Edisonweg',
      house_number: '4',
      postal_code: '4382 NW',
      city: 'Vlissingen',
      country: 'NL',
    };

    getShipmentById.mockResolvedValue({
      ...sampleShipment,
      leg: 'print_to_customer',
      productType: 'Mug',
      size: 'L',
      weightKg: 0.8,
      pickupAddress: JSON.stringify(address),
      deliveryAddress: JSON.stringify(address),
      capacityDate: '2026-11-28',
      logs: [
        {
          eventType: 'in_transit',
          reason: null,
          nextAttemptDate: null,
          resolved: true,
          createdAt: new Date('2026-11-28T09:12:00Z'),
        },
      ],
    });

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.meta.message_type).toBe('shipment_detail');
    expect(body.data.shipment.shipment_id).toBe('SHP-000312');
    expect(body.data.shipment.product_type).toBe('Mug');
    expect(body.data.shipment.pickup_address).toEqual(address);
    expect(body.data.shipment.delivery_address).toEqual(address);
    expect(body.data.shipment.logs).toEqual([
      {
        event_type: 'in_transit',
        reason: null,
        next_attempt_date: null,
        resolved: true,
        created_at: '2026-11-28T09:12:00.000Z',
      },
    ]);
  });

  it('returns 404 when shipment does not exist', async () => {
    getShipmentById.mockResolvedValue(null);

    const res = await fetch(`${baseUrl}/api/shipments/SHP-999999`);
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error.code).toBe('NOT_FOUND');
  });
});

const ctOutboxRow = { id: 1, target: 'controltower', messageType: 'picked_up', payload: '{}' };
const printingOutboxRow = { id: 2, target: 'printing', messageType: 'blanks_ready', payload: '{}' };

describe('POST /api/shipments/:shipmentId/status', () => {
  it('updates status to picked_up and delivers the outbox event', async () => {
    updateStatus.mockResolvedValue({
      shipment: { ...sampleShipment, status: 'picked_up' },
      outboxMessages: [ctOutboxRow],
    });
    deliver.mockResolvedValue([{ target: 'controltower', message_type: 'picked_up', delivered: true, error: null }]);

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'picked_up' }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.shipment.status).toBe('picked_up');
    expect(body.data.control_tower_notified).toBe(true);
    expect(body.data.warning).toBeNull();
    expect(deliver).toHaveBeenCalledWith([ctOutboxRow]);
  });

  it('updates status to in_transit with custom eta and delivers outbox event', async () => {
    const customEta = new Date('2026-12-05T15:30:00Z');
    updateStatus.mockResolvedValue({
      shipment: { ...sampleShipment, status: 'in_transit', eta: customEta },
      outboxMessages: [ctOutboxRow],
    });
    deliver.mockResolvedValue([{ target: 'controltower', message_type: 'in_transit', delivered: true, error: null }]);

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'in_transit',
        eta: '2026-12-05T15:30:00Z',
      }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.shipment.eta).toBe('2026-12-05T15:30:00.000Z');
    expect(updateStatus).toHaveBeenCalledWith('SHP-000312', {
      status: 'in_transit',
      eta: customEta,
      timestamp: undefined,
      reason: undefined,
      nextAttemptDate: undefined,
    });
    expect(deliver).toHaveBeenCalledWith([ctOutboxRow]);
  });

  it('returns a retry warning when control tower is unreachable', async () => {
    updateStatus.mockResolvedValue({
      shipment: { ...sampleShipment, status: 'delivered', deliveredAt: new Date('2026-12-03T12:00:00Z') },
      outboxMessages: [ctOutboxRow],
    });
    deliver.mockResolvedValue([
      { target: 'controltower', message_type: 'delivered', delivered: false, error: 'fetch failed' },
    ]);

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'delivered' }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.shipment.status).toBe('delivered');
    expect(body.data.control_tower_notified).toBe(false);
    expect(body.data.warning).toContain('retried automatically');
  });

  it('notifies both control tower and printing when warehouse_to_printing shipment is delivered', async () => {
    const deliveredAt = new Date('2026-12-03T12:00:00Z');
    updateStatus.mockResolvedValue({
      shipment: {
        ...sampleShipment,
        leg: 'warehouse_to_printing',
        status: 'delivered',
        deliveredAt,
      },
      outboxMessages: [ctOutboxRow, printingOutboxRow],
    });
    deliver.mockResolvedValue([
      { target: 'controltower', message_type: 'delivered', delivered: true, error: null },
      { target: 'printing', message_type: 'blanks_ready', delivered: true, error: null },
    ]);

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'delivered' }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.control_tower_notified).toBe(true);
    expect(body.data.printing_notified).toBe(true);
    expect(deliver).toHaveBeenCalledWith([ctOutboxRow, printingOutboxRow]);
  });

  it('handles failed_delivery with reason and next_attempt_date', async () => {
    updateStatus.mockResolvedValue({
      shipment: { ...sampleShipment, status: 'failed_delivery' },
      outboxMessages: [ctOutboxRow],
    });
    deliver.mockResolvedValue([{ target: 'controltower', message_type: 'delivery_failed', delivered: true, error: null }]);

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'failed_delivery',
        reason: 'incorrect_address',
        next_attempt_date: '2026-12-02',
      }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.shipment.status).toBe('failed_delivery');
    expect(updateStatus).toHaveBeenCalledWith('SHP-000312', {
      status: 'failed_delivery',
      eta: undefined,
      timestamp: undefined,
      reason: 'incorrect_address',
      nextAttemptDate: '2026-12-02',
    });
  });

  it('updates status to unknown when package is lost', async () => {
    updateStatus.mockResolvedValue({
      shipment: { ...sampleShipment, status: 'unknown' },
      outboxMessages: [ctOutboxRow],
    });
    deliver.mockResolvedValue([{ target: 'controltower', message_type: 'shipment_unknown', delivered: true, error: null }]);

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'unknown' }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.shipment.status).toBe('unknown');
    expect(body.data.control_tower_notified).toBe(true);
  });

  it('returns 400 when failed_delivery has no reason', async () => {
    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'failed_delivery' }),
    });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(updateStatus).not.toHaveBeenCalled();
  });

  it('returns 409 when shipment is already delivered and does not deliver outbox', async () => {
    updateStatus.mockRejectedValue(
      new ConflictError('Delivered shipments cannot change status'),
    );

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'in_transit' }),
    });
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error.code).toBe('CONFLICT');
    expect(deliver).not.toHaveBeenCalled();
  });

  it('returns 404 when shipment does not exist', async () => {
    updateStatus.mockResolvedValue(null);

    const res = await fetch(`${baseUrl}/api/shipments/SHP-999999/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'delivered' }),
    });
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error.code).toBe('NOT_FOUND');
  });
});

describe('PATCH /api/shipments/:shipmentId/eta', () => {
  it('updates eta and delivers outbox event to control tower', async () => {
    const newEta = new Date('2026-12-06T18:00:00Z');
    updateEta.mockResolvedValue({
      shipment: { ...sampleShipment, eta: newEta },
      outboxMessages: [ctOutboxRow],
    });
    deliver.mockResolvedValue([{ target: 'controltower', message_type: 'in_transit', delivered: true, error: null }]);

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/eta`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eta: '2026-12-06T18:00:00Z' }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.meta.message_type).toBe('shipment_eta_updated');
    expect(body.data.shipment.eta).toBe('2026-12-06T18:00:00.000Z');
    expect(body.data.control_tower_notified).toBe(true);
    expect(updateEta).toHaveBeenCalledWith('SHP-000312', newEta);
    expect(deliver).toHaveBeenCalledWith([ctOutboxRow]);
  });

  it('returns 400 VALIDATION_ERROR for an invalid eta', async () => {
    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/eta`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eta: 'not-a-date' }),
    });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(updateEta).not.toHaveBeenCalled();
  });

  it('returns 409 when shipment is not in transit and does not deliver outbox', async () => {
    updateEta.mockRejectedValue(
      new ConflictError('ETA can only be updated while the shipment is in transit'),
    );

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/eta`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eta: '2026-12-06T18:00:00Z' }),
    });
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error.code).toBe('CONFLICT');
    expect(deliver).not.toHaveBeenCalled();
  });

  it('returns 404 when shipment does not exist', async () => {
    updateEta.mockResolvedValue(null);

    const res = await fetch(`${baseUrl}/api/shipments/SHP-999999/eta`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eta: '2026-12-06T18:00:00Z' }),
    });
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error.code).toBe('NOT_FOUND');
  });
});
