import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const { getShipments, getShipmentById, updateStatus, updateEta } = vi.hoisted(() => ({
  getShipments: vi.fn(),
  getShipmentById: vi.fn(),
  updateStatus: vi.fn(),
  updateEta: vi.fn(),
}));
const { sendControlTowerEvent } = vi.hoisted(() => ({
  sendControlTowerEvent: vi.fn(),
}));
const { notifyPrintingBlanksReady } = vi.hoisted(() => ({
  notifyPrintingBlanksReady: vi.fn(),
}));

vi.mock('../src/services/index.js', () => ({
  shipmentService: { getShipments, getShipmentById, updateStatus, updateEta },
}));
vi.mock('../src/lib/controlTower.js', () => ({
  sendControlTowerEvent,
}));
vi.mock('../src/lib/printing.js', () => ({
  notifyPrintingBlanksReady,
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
  sendControlTowerEvent.mockReset();
  notifyPrintingBlanksReady.mockReset();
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

describe('POST /api/shipments/:shipmentId/status', () => {
  it('updates status to picked_up and notifies control tower', async () => {
    updateStatus.mockResolvedValue({ ...sampleShipment, status: 'picked_up' });
    sendControlTowerEvent.mockResolvedValue({ sent: true });

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'picked_up' }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.shipment.status).toBe('picked_up');
    expect(body.data.control_tower_notified).toBe(true);
    expect(sendControlTowerEvent).toHaveBeenCalledWith('picked_up', {
      order_number: 'ORD-2026-000123',
      shipment_id: 'SHP-000312',
      leg: 'print_to_customer',
    });
  });

  it('updates status to in_transit with custom eta and notifies control tower', async () => {
    const customEta = new Date('2026-12-05T15:30:00Z');
    updateStatus.mockResolvedValue({ ...sampleShipment, status: 'in_transit', eta: customEta });
    sendControlTowerEvent.mockResolvedValue({ sent: true });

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
    expect(sendControlTowerEvent).toHaveBeenCalledWith('in_transit', {
      order_number: 'ORD-2026-000123',
      shipment_id: 'SHP-000312',
      leg: 'print_to_customer',
      eta: '2026-12-05T15:30:00.000Z',
    });
  });

  it('updates status to delivered and sends delivered_at to control tower', async () => {
    const deliveredAt = new Date('2026-12-03T12:00:00Z');
    updateStatus.mockResolvedValue({ ...sampleShipment, status: 'delivered', deliveredAt });
    sendControlTowerEvent.mockResolvedValue({ sent: true });

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'delivered' }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.shipment.status).toBe('delivered');
    expect(sendControlTowerEvent).toHaveBeenCalledWith('delivered', {
      order_number: 'ORD-2026-000123',
      shipment_id: 'SHP-000312',
      leg: 'print_to_customer',
      delivered_at: '2026-12-03T12:00:00.000Z',
    });
  });

  it('notifies printing when warehouse_to_printing shipment is delivered', async () => {
    const deliveredAt = new Date('2026-12-03T12:00:00Z');
    updateStatus.mockResolvedValue({
      ...sampleShipment,
      leg: 'warehouse_to_printing',
      status: 'delivered',
      deliveredAt,
    });
    sendControlTowerEvent.mockResolvedValue({ sent: true });
    notifyPrintingBlanksReady.mockResolvedValue({ sent: true });

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'delivered' }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.printing_notified).toBe(true);
    expect(notifyPrintingBlanksReady).toHaveBeenCalledWith('ORD-2026-000123');
    expect(sendControlTowerEvent).toHaveBeenCalledWith('delivered', {
      order_number: 'ORD-2026-000123',
      shipment_id: 'SHP-000312',
      leg: 'warehouse_to_printing',
      delivered_at: '2026-12-03T12:00:00.000Z',
    });
  });

  it('sends delivery_failed event with reason and next_attempt_date', async () => {
    updateStatus.mockResolvedValue({ ...sampleShipment, status: 'failed_delivery' });
    sendControlTowerEvent.mockResolvedValue({ sent: true });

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
    expect(sendControlTowerEvent).toHaveBeenCalledWith('delivery_failed', {
      order_number: 'ORD-2026-000123',
      shipment_id: 'SHP-000312',
      leg: 'print_to_customer',
      reason: 'incorrect_address',
      next_attempt_date: '2026-12-02',
    });
  });

  it('updates status to unknown when package is lost and notifies control tower', async () => {
    updateStatus.mockResolvedValue({ ...sampleShipment, status: 'unknown' });
    sendControlTowerEvent.mockResolvedValue({ sent: true });

    const res = await fetch(`${baseUrl}/api/shipments/SHP-000312/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'unknown' }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.shipment.status).toBe('unknown');
    expect(sendControlTowerEvent).toHaveBeenCalledWith('shipment_unknown', {
      order_number: 'ORD-2026-000123',
      shipment_id: 'SHP-000312',
      leg: 'print_to_customer',
      reason: 'package_lost',
    });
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

  it('returns 409 when shipment is already delivered and does not notify control tower', async () => {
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
    expect(sendControlTowerEvent).not.toHaveBeenCalled();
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
  it('updates eta and sends updated eta to control tower', async () => {
    const newEta = new Date('2026-12-06T18:00:00Z');
    updateEta.mockResolvedValue({ ...sampleShipment, eta: newEta });
    sendControlTowerEvent.mockResolvedValue({ sent: true });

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
    expect(sendControlTowerEvent).toHaveBeenCalledWith('in_transit', {
      order_number: 'ORD-2026-000123',
      shipment_id: 'SHP-000312',
      leg: 'print_to_customer',
      eta: '2026-12-06T18:00:00.000Z',
    });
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

  it('returns 409 when shipment is not in transit and does not send in_transit event', async () => {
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
    expect(sendControlTowerEvent).not.toHaveBeenCalled();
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
