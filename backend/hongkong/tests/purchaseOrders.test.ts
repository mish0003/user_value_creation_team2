import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the database service with fakes, so the tests need no SQLite file
const { getPurchaseOrders, getPurchaseOrder, receivePurchaseOrder, dispatch, resendDispatchNotice } = vi.hoisted(() => ({
  getPurchaseOrders: vi.fn(),
  getPurchaseOrder: vi.fn(),
  receivePurchaseOrder: vi.fn(),
  dispatch: vi.fn(),
  resendDispatchNotice: vi.fn(),
}));
vi.mock('../src/services/index.js', () => ({
  purchaseOrderService: { getPurchaseOrders, getPurchaseOrder, receivePurchaseOrder, dispatch, resendDispatchNotice },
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
  // A shipment as the service loads it (US-HK-04): the lines point to the purchase order line
  shipments: [{
    asnNumber: 'ASN-000044',
    status: 'in_transit',
    dispatchedAt: new Date('2026-11-23T09:00:00Z'),
    eta: '2026-12-08',
    poDispatchedSentAt: new Date('2026-11-23T09:00:01Z'),
    customsLocation: null,
    customsReleaseDate: null,
    lines: [{ quantity: 200, purchaseOrderLine: { lineNumber: 1, sku: 'SKU02LW' } }],
  }],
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

describe('POST /api/purchase-orders (US-HK-02)', () => {
  // A create_purchase_order message as the warehouse sends it (contracts.md 5.4)
  function createPurchaseOrderMessage() {
    return {
      meta: {
        message_id: '7c1e4b2a-9d3f-4a8e-b6c5-2f1d0e9a8b7c',
        message_type: 'create_purchase_order',
        source: 'warehouse',
        sent_at: '2026-12-03T02:00:00.000Z',
        version: 1,
      },
      data: {
        po_number: 'PO-2026-000047',
        lines: [
          { line_number: 1, sku: 'SKU02LW', quantity: 200 },
          { line_number: 2, sku: 'SKU03MP', quantity: 50 },
        ],
      },
    };
  }

  function post(body: unknown) {
    return fetch(`${baseUrl}/api/purchase-orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  beforeEach(() => {
    receivePurchaseOrder.mockReset();
  });

  it('saves the purchase order and answers 201 with the status and the planned dispatch date', async () => {
    receivePurchaseOrder.mockResolvedValue({ poNumber: 'PO-2026-000047', status: 'received', plannedDispatchDate: '2026-12-24' });

    const res = await post(createPurchaseOrderMessage());
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.meta).toMatchObject({ message_type: 'purchase_order_received', source: 'hongkong', version: 1 });
    expect(body.data).toEqual({ po_number: 'PO-2026-000047', status: 'received', planned_dispatch_date: '2026-12-24' });
    expect(receivePurchaseOrder).toHaveBeenCalledWith({
      messageId: '7c1e4b2a-9d3f-4a8e-b6c5-2f1d0e9a8b7c',
      source: 'warehouse',
      poNumber: 'PO-2026-000047',
      lines: [
        { lineNumber: 1, sku: 'SKU02LW', quantity: 200 },
        { lineNumber: 2, sku: 'SKU03MP', quantity: 50 },
      ],
    });
  });

  it('returns 400 VALIDATION_ERROR that lists the wrong meta fields (E1)', async () => {
    const message = createPurchaseOrderMessage();
    const meta: Record<string, unknown> = message.meta;
    delete meta.message_id;
    meta.message_type = 'create_booking';
    meta.version = 2;

    const res = await post(message);
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.map((detail: { field: string }) => detail.field).sort()).toEqual([
      'meta.message_id', 'meta.message_type', 'meta.version',
    ]);
    expect(receivePurchaseOrder).not.toHaveBeenCalled();
  });

  it('returns 400 that names the wrong field per line: quantity 0, no sku, a repeated line_number (E2)', async () => {
    const message = createPurchaseOrderMessage();
    message.data.lines = [
      { line_number: 1, sku: 'SKU02LW', quantity: 0 },
      { line_number: 2, sku: '', quantity: 50 },
    ];
    const first = await (await post(message)).json();
    expect(first.error.details.map((detail: { field: string }) => detail.field).sort()).toEqual([
      'data.lines.0.quantity', 'data.lines.1.sku',
    ]);

    message.data.lines = [
      { line_number: 1, sku: 'SKU02LW', quantity: 200 },
      { line_number: 1, sku: 'SKU03MP', quantity: 50 },
    ];
    const repeated = await (await post(message)).json();
    expect(repeated.error.details).toEqual([
      { field: 'data.lines.1.line_number', message: 'line_number must be unique within the purchase order' },
    ]);
    expect(receivePurchaseOrder).not.toHaveBeenCalled();
  });

  it('returns 400 for a purchase order without lines or with a wrong po_number', async () => {
    const message = createPurchaseOrderMessage();
    message.data.lines = [];
    message.data.po_number = 'PO-47';

    const body = await (await post(message)).json();

    expect(body.error.details.map((detail: { field: string }) => detail.field).sort()).toEqual(['data.lines', 'data.po_number']);
    expect(receivePurchaseOrder).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR, not 500, when the body is not valid JSON', async () => {
    const res = await fetch(`${baseUrl}/api/purchase-orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"meta": {',
    });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(receivePurchaseOrder).not.toHaveBeenCalled();
  });

  it('accepts sent_at with a time zone offset and an uppercase message_id', async () => {
    receivePurchaseOrder.mockResolvedValue({ poNumber: 'PO-2026-000047', status: 'received', plannedDispatchDate: '2026-12-24' });
    const message = createPurchaseOrderMessage();
    message.meta.sent_at = '2026-12-03T03:00:00+01:00';
    message.meta.message_id = message.meta.message_id.toUpperCase();

    expect((await post(message)).status).toBe(201);
  });

  it('returns 409 DUPLICATE with the po_number in the details when it was already received (A1)', async () => {
    receivePurchaseOrder.mockRejectedValue(
      new AppError(409, 'DUPLICATE', 'Purchase order PO-2026-000047 was already received', [{ po_number: 'PO-2026-000047' }]),
    );

    const res = await post(createPurchaseOrderMessage());
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error).toEqual({
      code: 'DUPLICATE',
      message: 'Purchase order PO-2026-000047 was already received',
      details: [{ po_number: 'PO-2026-000047' }],
    });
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

  it('adds every shipment for the detail view (US-HK-04)', async () => {
    getPurchaseOrder.mockResolvedValue(dispatchedOrder);

    const body = await (await fetch(`${baseUrl}/api/purchase-orders/PO-2026-000044`)).json();

    expect(body.data.lines).toEqual([
      { line_number: 1, sku: 'SKU02LW', quantity: 200 },
      { line_number: 2, sku: 'SKU01SB', quantity: 100 },
    ]);
    expect(body.data.shipments).toEqual([
      {
        asn_number: 'ASN-000044',
        status: 'in_transit',
        dispatched_at: '2026-11-23T09:00:00.000Z',
        eta: '2026-12-08',
        dispatch_notice_sent: true,
        customs_location: null,
        expected_release_date: null,
        lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 200 }],
      },
    ]);
  });

  it('returns an empty shipment list for a purchase order that is not dispatched yet', async () => {
    getPurchaseOrder.mockResolvedValue(receivedOrder);

    const body = await (await fetch(`${baseUrl}/api/purchase-orders/PO-2026-000045`)).json();

    expect(body.data.status).toBe('received');
    expect(body.data.eta).toBeNull();
    expect(body.data.shipments).toEqual([]);
  });

  it('shows where a shipment is held in customs and until when', async () => {
    const [shipment] = dispatchedOrder.shipments;
    getPurchaseOrder.mockResolvedValue({
      ...dispatchedOrder,
      shipments: [{ ...shipment, status: 'in_customs', customsLocation: 'Rotterdam', customsReleaseDate: '2026-12-12' }],
    });

    const body = await (await fetch(`${baseUrl}/api/purchase-orders/PO-2026-000044`)).json();

    expect(body.data.shipments[0]).toMatchObject({ status: 'in_customs', customs_location: 'Rotterdam', expected_release_date: '2026-12-12' });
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
