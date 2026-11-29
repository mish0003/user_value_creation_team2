import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the database service with fakes, so the tests need no SQLite file
const { getPurchaseOrders, getPurchaseOrder, dispatch, resendDispatchNotice } = vi.hoisted(() => ({
  getPurchaseOrders: vi.fn(),
  getPurchaseOrder: vi.fn(),
  dispatch: vi.fn(),
  resendDispatchNotice: vi.fn(),
}));
vi.mock('../src/services/index.js', () => ({
  purchaseOrderService: { getPurchaseOrders, getPurchaseOrder, dispatch, resendDispatchNotice },
}));
import { AppError } from '../src/lib/errors.js';

import { app } from '../src/app.js';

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
  shipments: [{ eta: '2026-12-08', poDispatchedSentAt: new Date('2026-11-23T09:00:01Z') }],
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
});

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

describe('POST /api/purchase-orders/{po_number}/dispatch', () => {
  const dispatchedNow = { ...receivedOrder, status: 'dispatched', shipments: [{ eta: '2026-12-14', poDispatchedSentAt: new Date() }] };

  it('dispatches the purchase order and says the control tower was told', async () => {
    dispatch.mockResolvedValue({ purchaseOrder: dispatchedNow, controlTowerNotified: true });

    const response = await fetch(`${baseUrl}/api/purchase-orders/PO-2026-000045/dispatch`, { method: 'POST' });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(dispatch).toHaveBeenCalledWith('PO-2026-000045');
    expect(body.data.purchase_order).toMatchObject({ status: 'dispatched', eta: '2026-12-14', dispatch_notice_sent: true });
    expect(body.data.control_tower_notified).toBe(true);
    expect(body.data.warning).toBeNull();
  });

  it('warns when the control tower was not told', async () => {
    dispatch.mockResolvedValue({
      purchaseOrder: { ...dispatchedNow, shipments: [{ eta: '2026-12-14', poDispatchedSentAt: null }] },
      controlTowerNotified: false,
      controlTowerError: 'fetch failed',
    });

    const body = await (await fetch(`${baseUrl}/api/purchase-orders/PO-2026-000045/dispatch`, { method: 'POST' })).json();

    expect(body.data.purchase_order.dispatch_notice_sent).toBe(false);
    expect(body.data.warning).toContain('fetch failed');
  });

  it('returns 409 DUPLICATE for a purchase order that was already dispatched', async () => {
    dispatch.mockRejectedValue(new AppError(409, 'DUPLICATE', 'Purchase order PO-2026-000044 was already dispatched'));
    const response = await fetch(`${baseUrl}/api/purchase-orders/PO-2026-000044/dispatch`, { method: 'POST' });
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('DUPLICATE');
  });

  it('returns 400 for a wrong po_number', async () => {
    const response = await fetch(`${baseUrl}/api/purchase-orders/PO-1/dispatch`, { method: 'POST' });
    expect(response.status).toBe(400);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('POST /api/purchase-orders/{po_number}/dispatch-notice', () => {
  it('sends the dispatch notice again', async () => {
    resendDispatchNotice.mockResolvedValue({ purchaseOrder: dispatchedOrder, controlTowerNotified: true });
    const response = await fetch(`${baseUrl}/api/purchase-orders/PO-2026-000044/dispatch-notice`, { method: 'POST' });
    expect(response.status).toBe(200);
    expect(resendDispatchNotice).toHaveBeenCalledWith('PO-2026-000044');
    expect((await response.json()).data.control_tower_notified).toBe(true);
  });
});
