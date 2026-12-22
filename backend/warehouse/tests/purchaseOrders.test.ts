import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the real services with fake ones, so the endpoint tests need no SQLite database.
// The service itself is tested in PurchaseOrderService.test.ts.
const { purchaseOrderService, stockAlertService } = vi.hoisted(() => ({
  purchaseOrderService: { getPurchaseOrders: vi.fn(), receiveGoods: vi.fn(), markArrived: vi.fn(), createPurchaseOrder: vi.fn() },
  stockAlertService: { checkLowStock: vi.fn(), getAlerts: vi.fn() },
}));
vi.mock('../src/services/index.js', () => ({
  inventoryService: {}, reservationService: {}, stockCorrectionService: {}, stockAlertService, purchaseOrderService, reorderSettingsService: {},
}));

import { app } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';

// PO-2026-000046 from the seed, shaped like the database returns it
const order = {
  poNumber: 'PO-2026-000046', status: 'SENT_TO_SUPPLIER', triggerType: 'AUTO_ROP', expectedDelivery: null,
  createdAt: new Date('2026-11-28T02:00:00Z'),
  lines: [{ lineNumber: 1, requestedQuantity: 150, receivedQuantity: null, stock: { sku: 'SKU03MP' } }],
};

// What receiveGoods returns when all 150 T-shirts arrived
const receipt = {
  poNumber: 'PO-2026-000046',
  receivedAt: new Date('2026-12-02T10:30:00Z'),
  lines: [{ lineNumber: 1, sku: 'SKU03MP', stockId: 4, requestedQuantity: 150, receivedQuantity: 150, quantityMismatch: false }],
  controlTowerNotified: true,
};

const receiptBody = (lines: unknown[], operatorId?: string) => ({
  meta: { message_type: 'goods_receipt', source: 'warehouse' },
  data: { lines, ...(operatorId ? { operator_id: operatorId } : {}) },
});

let server: Server;
let baseUrl: string;

// Start the app on a free port (0 = let the computer choose), so the test never clashes with port 3002
beforeAll(() => {
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://localhost:${port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  vi.resetAllMocks();
  purchaseOrderService.receiveGoods.mockResolvedValue(receipt);
  stockAlertService.checkLowStock.mockResolvedValue([]);
});

function post(path: string, body: unknown) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('GET /api/purchase-orders', () => {
  it('returns the purchase orders with their lines in snake_case', async () => {
    purchaseOrderService.getPurchaseOrders.mockResolvedValue([order]);

    const response = await fetch(`${baseUrl}/api/purchase-orders`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meta.message_type).toBe('purchase_order_list');
    expect(body.data.purchase_orders[0]).toEqual({
      po_number: 'PO-2026-000046', status: 'SENT_TO_SUPPLIER', trigger_type: 'AUTO_ROP', expected_delivery: null,
      created_at: '2026-11-28T02:00:00.000Z',
      lines: [{ line_number: 1, sku: 'SKU03MP', requested_quantity: 150, received_quantity: null }],
    });
    expect(purchaseOrderService.getPurchaseOrders).toHaveBeenCalledWith(false);
  });

  it('returns only the open purchase orders with ?open=true', async () => {
    purchaseOrderService.getPurchaseOrders.mockResolvedValue([]);

    await fetch(`${baseUrl}/api/purchase-orders?open=true`);

    expect(purchaseOrderService.getPurchaseOrders).toHaveBeenCalledWith(true);
  });
});

describe('POST /api/purchase-orders/:po_number/receipt', () => {
  it('registers the receipt with the received quantity per line', async () => {
    const response = await post('/api/purchase-orders/PO-2026-000046/receipt',
      receiptBody([{ line_number: 1, sku: 'SKU03MP', quantity: 150 }], 'Jan de Vries'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(purchaseOrderService.receiveGoods).toHaveBeenCalledWith(
      'PO-2026-000046', [{ lineNumber: 1, sku: 'SKU03MP', quantity: 150 }], 'Jan de Vries',
    );
    expect(body.meta.message_type).toBe('goods_received');
    expect(body.data).toEqual({
      po_number: 'PO-2026-000046',
      received_at: '2026-12-02T10:30:00.000Z',
      lines: [{ line_number: 1, sku: 'SKU03MP', requested_quantity: 150, received_quantity: 150, quantity_mismatch: false }],
      control_tower_notified: true,
      warning: null,
      quantity_mismatches: 0,
    });
  });

  it('runs the low-stock check for the received SKUs, so a low-stock alert can be resolved', async () => {
    await post('/api/purchase-orders/PO-2026-000046/receipt', receiptBody([{ line_number: 1, sku: 'SKU03MP', quantity: 150 }]));

    expect(stockAlertService.checkLowStock).toHaveBeenCalledWith([4], { reportChanges: true });
  });

  it('still answers 200 when the low-stock check fails', async () => {
    stockAlertService.checkLowStock.mockRejectedValue(new Error('database is locked'));

    const response = await post('/api/purchase-orders/PO-2026-000046/receipt', receiptBody([{ line_number: 1, sku: 'SKU03MP', quantity: 150 }]));

    expect(response.status).toBe(200);
  });

  it('returns a warning when the control tower could not be told', async () => {
    purchaseOrderService.receiveGoods.mockResolvedValue({ ...receipt, controlTowerNotified: false, controlTowerError: 'fetch failed' });

    const body = await (await post('/api/purchase-orders/PO-2026-000046/receipt',
      receiptBody([{ line_number: 1, sku: 'SKU03MP', quantity: 150 }]))).json();

    expect(body.data.warning).toBe('Goods received, but the control tower has not been told yet (fetch failed); the warehouse keeps trying');
  });

  it('counts the lines whose quantity differs from the order', async () => {
    purchaseOrderService.receiveGoods.mockResolvedValue({
      ...receipt, lines: [{ ...receipt.lines[0], receivedQuantity: 140, quantityMismatch: true }],
    });

    const body = await (await post('/api/purchase-orders/PO-2026-000046/receipt',
      receiptBody([{ line_number: 1, sku: 'SKU03MP', quantity: 140 }]))).json();

    expect(body.data.quantity_mismatches).toBe(1);
    expect(body.data.lines[0]).toMatchObject({ received_quantity: 140, quantity_mismatch: true });
  });

  it('returns 409 DUPLICATE from the service when the purchase order was already received', async () => {
    purchaseOrderService.receiveGoods.mockRejectedValue(new AppError(409, 'DUPLICATE', 'Purchase order PO-2026-000046 was already received'));

    const response = await post('/api/purchase-orders/PO-2026-000046/receipt', receiptBody([{ line_number: 1, sku: 'SKU03MP', quantity: 150 }]));

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('DUPLICATE');
    expect(stockAlertService.checkLowStock).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR for a wrong purchase order number', async () => {
    const response = await post('/api/purchase-orders/PO-46/receipt', receiptBody([{ line_number: 1, sku: 'SKU03MP', quantity: 150 }]));

    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
    expect(purchaseOrderService.receiveGoods).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR for a negative quantity', async () => {
    const response = await post('/api/purchase-orders/PO-2026-000046/receipt', receiptBody([{ line_number: 1, sku: 'SKU03MP', quantity: -1 }]));

    expect(response.status).toBe(400);
  });

  it('returns 400 VALIDATION_ERROR when nothing arrived at all', async () => {
    const response = await post('/api/purchase-orders/PO-2026-000046/receipt', receiptBody([{ line_number: 1, sku: 'SKU03MP', quantity: 0 }]));

    expect(response.status).toBe(400);
    expect(purchaseOrderService.receiveGoods).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR for the same line number twice', async () => {
    const response = await post('/api/purchase-orders/PO-2026-000046/receipt', receiptBody([
      { line_number: 1, sku: 'SKU03MP', quantity: 100 },
      { line_number: 1, sku: 'SKU03MP', quantity: 50 },
    ]));

    expect(response.status).toBe(400);
  });

  it('returns 400 VALIDATION_ERROR without lines', async () => {
    const response = await post('/api/purchase-orders/PO-2026-000046/receipt', receiptBody([]));

    expect(response.status).toBe(400);
  });
});

describe('POST /api/purchase-orders (S3-12)', () => {
  const newOrder = (data: unknown) => post('/api/purchase-orders', { meta: { message_type: 'create_purchase_order' }, data });
  const created = { ...order, poNumber: 'PO-2026-000047', status: 'SENT_TO_SUPPLIER', triggerType: 'MANUAL_OVERRIDE' };

  it('creates a purchase order for one SKU and answers 201 with it', async () => {
    purchaseOrderService.createPurchaseOrder.mockResolvedValue({ order: created, hongKongNotified: true });

    const response = await newOrder({ sku: 'SKU03MP', quantity: 150 });
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(purchaseOrderService.createPurchaseOrder).toHaveBeenCalledWith('SKU03MP', 150);
    expect(body.meta.message_type).toBe('purchase_order_created');
    expect(body.data).toMatchObject({
      purchase_order: { po_number: 'PO-2026-000047', status: 'SENT_TO_SUPPLIER', trigger_type: 'MANUAL_OVERRIDE' },
      hong_kong_notified: true,
      warning: null,
    });
  });

  it('still answers 201 with a warning while Hong Kong has not received it', async () => {
    purchaseOrderService.createPurchaseOrder.mockResolvedValue({
      order: { ...created, status: 'PENDING' }, hongKongNotified: false, hongKongError: 'fetch failed',
    });

    const body = await (await newOrder({ sku: 'SKU03MP', quantity: 150 })).json();

    expect(body.data.purchase_order.status).toBe('PENDING');
    expect(body.data.warning).toBe('Hong Kong has not received it yet (fetch failed); the warehouse keeps trying');
  });

  it('returns 400 VALIDATION_ERROR for a wrong SKU or a quantity below 1', async () => {
    expect((await newOrder({ sku: 'mug', quantity: 150 })).status).toBe(400);
    expect((await newOrder({ sku: 'SKU03MP', quantity: 0 })).status).toBe(400);
    expect((await newOrder({ sku: 'SKU03MP', quantity: 2.5 })).status).toBe(400);
    expect(purchaseOrderService.createPurchaseOrder).not.toHaveBeenCalled();
  });

  it('passes on 404 NOT_FOUND for a SKU that is not on the product list', async () => {
    purchaseOrderService.createPurchaseOrder.mockRejectedValue(new AppError(404, 'NOT_FOUND', 'SKU SKU09XX is not on the product list'));

    const response = await newOrder({ sku: 'SKU09XX', quantity: 5 });

    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe('NOT_FOUND');
  });
});

describe('POST /api/purchase-orders/:po_number/arrived', () => {
  it('marks the purchase order as arrived when DHL delivered it', async () => {
    purchaseOrderService.markArrived.mockResolvedValue({ ...order, status: 'ARRIVED' });

    const response = await post('/api/purchase-orders/PO-2026-000046/arrived', { meta: { message_type: 'shipment_delivered', source: 'dhl' }, data: { shipment_id: 'SHP-000301' } });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(purchaseOrderService.markArrived).toHaveBeenCalledWith('PO-2026-000046');
    expect(body.meta.message_type).toBe('purchase_order_arrived');
    expect(body.data.purchase_order).toMatchObject({ po_number: 'PO-2026-000046', status: 'ARRIVED' });
  });

  it('accepts a call without a body', async () => {
    purchaseOrderService.markArrived.mockResolvedValue({ ...order, status: 'ARRIVED' });

    const response = await fetch(`${baseUrl}/api/purchase-orders/PO-2026-000046/arrived`, { method: 'POST' });

    expect(response.status).toBe(200);
  });

  it('passes on 409 when the purchase order was already received', async () => {
    purchaseOrderService.markArrived.mockRejectedValue(new AppError(409, 'INVALID_STATUS', 'Purchase order PO-2026-000046 was already received'));

    const response = await post('/api/purchase-orders/PO-2026-000046/arrived', {});

    expect(response.status).toBe(409);
  });

  it('returns 400 VALIDATION_ERROR for a wrong purchase order number', async () => {
    const response = await post('/api/purchase-orders/PO-46/arrived', {});

    expect(response.status).toBe(400);
    expect(purchaseOrderService.markArrived).not.toHaveBeenCalled();
  });
});
