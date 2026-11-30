import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the database service with fakes, so the tests need no SQLite file
const { getPurchaseOrders, getPurchaseOrder, dispatch, resendNotice } = vi.hoisted(() => ({
  getPurchaseOrders: vi.fn(),
  getPurchaseOrder: vi.fn(),
  dispatch: vi.fn(),
  resendNotice: vi.fn(),
}));
vi.mock('../src/services/index.js', () => ({
  purchaseOrderService: { getPurchaseOrders, getPurchaseOrder },
  dispatchService: { dispatch, resendNotice },
}));

import { app } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';

const receivedOrder = {
  id: 1,
  poNumber: 'PO-2026-000045',
  status: 'received',
  plannedDispatchDate: '2026-12-18',
  receivedAt: new Date('2026-11-27T02:00:00Z'),
  updatedAt: new Date('2026-11-27T02:00:00Z'),
  lines: [
    { lineNumber: 1, sku: 'SKU02LW', quantity: 200 },
    { lineNumber: 2, sku: 'SKU01SB', quantity: 100 },
  ],
  shipments: [],
};

const dispatchedOrder = {
  ...receivedOrder,
  poNumber: 'PO-2026-000044',
  status: 'dispatched',
  shipments: [{ eta: '2026-12-08', asnNumber: 'ASN-000001', poDispatchedSentAt: new Date('2026-11-23T09:00:01Z') }],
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
  getPurchaseOrders.mockReset();
  getPurchaseOrder.mockReset();
  dispatch.mockReset();
  resendNotice.mockReset();
});

function postJson(path: string, body?: unknown) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('GET /api/purchase-orders', () => {
  it('returns the purchase order list in the meta/data format', async () => {
    getPurchaseOrders.mockResolvedValue([receivedOrder]);

    const res = await fetch(`${baseUrl}/api/purchase-orders`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.meta.source).toBe('hongkong');
    expect(body.meta.message_type).toBe('purchase_order_list');
    expect(body.meta.version).toBe(1);
    expect(body.data.purchase_orders).toEqual([
      {
        po_number: 'PO-2026-000045',
        status: 'received',
        planned_dispatch_date: '2026-12-18',
        eta: null,
        asn_number: null,
        dispatch_notice_sent: null,
        lines: [
          { line_number: 1, sku: 'SKU02LW', quantity: 200 },
          { line_number: 2, sku: 'SKU01SB', quantity: 100 },
        ],
        received_at: '2026-11-27T02:00:00.000Z',
        updated_at: '2026-11-27T02:00:00.000Z',
      },
    ]);
  });

  it('returns an empty list when there are no purchase orders', async () => {
    getPurchaseOrders.mockResolvedValue([]);

    const res = await fetch(`${baseUrl}/api/purchase-orders`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.purchase_orders).toEqual([]);
  });

  it('returns 500 INTERNAL_ERROR when the database fails', async () => {
    getPurchaseOrders.mockRejectedValue(new Error('database is locked'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await fetch(`${baseUrl}/api/purchase-orders`);
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error.code).toBe('INTERNAL_ERROR');
    consoleError.mockRestore();
  });
});

describe('GET /api/purchase-orders/{po_number} (HK-08)', () => {
  it('returns the status and the ETA of the latest shipment', async () => {
    getPurchaseOrder.mockResolvedValue(dispatchedOrder);

    const res = await fetch(`${baseUrl}/api/purchase-orders/PO-2026-000044`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.meta.message_type).toBe('purchase_order_status');
    expect(body.data.po_number).toBe('PO-2026-000044');
    expect(body.data.status).toBe('dispatched');
    expect(body.data.eta).toBe('2026-12-08');
    expect(body.data.asn_number).toBe('ASN-000001');
    expect(body.data.dispatch_notice_sent).toBe(true);
    expect(getPurchaseOrder).toHaveBeenCalledWith('PO-2026-000044');
  });

  it('returns 404 NOT_FOUND for an unknown po_number', async () => {
    getPurchaseOrder.mockResolvedValue(null);

    const res = await fetch(`${baseUrl}/api/purchase-orders/PO-2026-999999`);
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error.code).toBe('NOT_FOUND');
  });

  it('returns 400 VALIDATION_ERROR for a badly formatted po_number', async () => {
    const res = await fetch(`${baseUrl}/api/purchase-orders/REPL-45`);
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details[0].field).toBe('po_number');
    expect(getPurchaseOrder).not.toHaveBeenCalled();
  });
});

describe('POST /api/purchase-orders/{po_number}/dispatch (T20)', () => {
  it('dispatches and answers 201 with the ASN number', async () => {
    dispatch.mockResolvedValue({
      poNumber: 'PO-2026-000045',
      asnNumber: 'ASN-000002',
      eta: '2026-12-12',
      controlTowerNotified: true,
    });

    const res = await postJson('/api/purchase-orders/PO-2026-000045/dispatch', { eta: '2026-12-12' });
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.meta.message_type).toBe('purchase_order_dispatched');
    expect(body.data).toEqual({
      po_number: 'PO-2026-000045',
      asn_number: 'ASN-000002',
      eta: '2026-12-12',
      control_tower_notified: true,
      warning: null,
    });
    expect(dispatch).toHaveBeenCalledWith('PO-2026-000045', '2026-12-12');
  });

  it('answers with a warning when the control tower was not told (E3)', async () => {
    dispatch.mockResolvedValue({
      poNumber: 'PO-2026-000045',
      asnNumber: 'ASN-000002',
      eta: '2026-12-12',
      controlTowerNotified: false,
      controlTowerError: 'fetch failed',
    });

    const res = await postJson('/api/purchase-orders/PO-2026-000045/dispatch', { eta: '2026-12-12' });
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.data.control_tower_notified).toBe(false);
    expect(body.data.warning).toContain('ASN-000002');
    expect(body.data.warning).toContain('fetch failed');
  });

  it('returns 400 VALIDATION_ERROR when the ETA is missing', async () => {
    const res = await postJson('/api/purchase-orders/PO-2026-000045/dispatch', {});
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details[0].field).toBe('eta');
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('passes 409 INVALID_STATUS from the service on', async () => {
    dispatch.mockRejectedValue(new AppError(409, 'INVALID_STATUS', 'already dispatched'));

    const res = await postJson('/api/purchase-orders/PO-2026-000044/dispatch', { eta: '2026-12-12' });
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error.code).toBe('INVALID_STATUS');
  });
});

describe('POST /api/purchase-orders/{po_number}/dispatch-notice (E3 resend)', () => {
  it('resends the notice and answers 200', async () => {
    resendNotice.mockResolvedValue({
      poNumber: 'PO-2026-000045',
      asnNumber: 'ASN-000002',
      eta: '2026-12-12',
      controlTowerNotified: true,
    });

    const res = await postJson('/api/purchase-orders/PO-2026-000045/dispatch-notice');
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.meta.message_type).toBe('dispatch_notice_resent');
    expect(body.data.control_tower_notified).toBe(true);
    expect(resendNotice).toHaveBeenCalledWith('PO-2026-000045');
  });
});
