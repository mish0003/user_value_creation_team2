import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the real services with fake ones, so the endpoint tests need no SQLite database.
// The service itself is tested in ReturnService.test.ts.
const { returnService, stockAlertService } = vi.hoisted(() => ({
  returnService: { getOrderReturns: vi.fn(), registerReturns: vi.fn() },
  stockAlertService: { checkLowStock: vi.fn(), getAlerts: vi.fn() },
}));
vi.mock('../src/services/index.js', () => ({
  inventoryService: {}, reservationService: {}, stockCorrectionService: {}, purchaseOrderService: {},
  reorderSettingsService: {}, stockAlertService, returnService,
}));

import { app } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';

// ORD-2026-000102: line 1 = 5 mugs shipped, 1 already returned; line 2 still reserved
const lines = [
  { lineNumber: 1, quantity: 5, status: 'picked', stock: { sku: 'SKU02LW' }, returns: [{ quantity: 1 }] },
  { lineNumber: 2, quantity: 1, status: 'reserved', stock: { sku: 'SKU02LW' }, returns: [] },
];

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
  returnService.getOrderReturns.mockResolvedValue(lines);
  returnService.registerReturns.mockResolvedValue([{ lineNumber: 1, sku: 'SKU02LW', stockId: 3, quantity: 2, condition: 'SELLABLE' }]);
  stockAlertService.checkLowStock.mockResolvedValue([]);
});

const post = (orderNumber: string, lines: unknown[], operatorId?: string) => fetch(`${baseUrl}/api/orders/${orderNumber}/returns`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ meta: { message_type: 'register_returns', source: 'warehouse' }, data: { lines, ...(operatorId ? { operator_id: operatorId } : {}) } }),
});

describe('GET /api/orders/:order_number/returns', () => {
  it('shows per line what was shipped, returned and can still come back', async () => {
    const response = await fetch(`${baseUrl}/api/orders/ORD-2026-000102/returns`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meta.message_type).toBe('order_returns');
    expect(body.data.lines).toEqual([
      { line_number: 1, sku: 'SKU02LW', status: 'picked', quantity_shipped: 5, quantity_returned: 1, returnable_quantity: 4 },
      { line_number: 2, sku: 'SKU02LW', status: 'reserved', quantity_shipped: 0, quantity_returned: 0, returnable_quantity: 0 },
    ]);
  });

  it('returns 404 NOT_FOUND for an order without reservations', async () => {
    returnService.getOrderReturns.mockRejectedValue(new AppError(404, 'NOT_FOUND', 'Order ORD-2026-000999 has no reservations'));

    const response = await fetch(`${baseUrl}/api/orders/ORD-2026-000999/returns`);

    expect(response.status).toBe(404);
  });

  it('returns 400 VALIDATION_ERROR for a wrong order number', async () => {
    const response = await fetch(`${baseUrl}/api/orders/ORDER-1/returns`);

    expect(response.status).toBe(400);
  });
});

describe('POST /api/orders/:order_number/returns', () => {
  it('registers the returned products and answers with the updated lines', async () => {
    const response = await post('ORD-2026-000102', [{ line_number: 1, quantity: 2, condition: 'SELLABLE' }], 'Jan de Vries');
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(returnService.registerReturns).toHaveBeenCalledWith(
      'ORD-2026-000102', [{ lineNumber: 1, quantity: 2, condition: 'SELLABLE' }], 'Jan de Vries',
    );
    expect(body.meta.message_type).toBe('returns_registered');
    expect(body.data.registered).toEqual([{ line_number: 1, sku: 'SKU02LW', quantity: 2, condition: 'SELLABLE' }]);
    expect(body.data.lines[0].line_number).toBe(1);
  });

  it('runs the low-stock check for sellable products, so an alert can be resolved', async () => {
    await post('ORD-2026-000102', [{ line_number: 1, quantity: 2, condition: 'SELLABLE' }]);

    expect(stockAlertService.checkLowStock).toHaveBeenCalledWith([3], { reportChanges: true });
  });

  it('runs no low-stock check when everything was written off', async () => {
    returnService.registerReturns.mockResolvedValue([{ lineNumber: 1, sku: 'SKU02LW', stockId: 3, quantity: 2, condition: 'WRITTEN_OFF' }]);

    await post('ORD-2026-000102', [{ line_number: 1, quantity: 2, condition: 'WRITTEN_OFF' }]);

    expect(stockAlertService.checkLowStock).not.toHaveBeenCalled();
  });

  it('still answers 200 when the low-stock check fails', async () => {
    stockAlertService.checkLowStock.mockRejectedValue(new Error('database is locked'));

    const response = await post('ORD-2026-000102', [{ line_number: 1, quantity: 2, condition: 'SELLABLE' }]);

    expect(response.status).toBe(200);
  });

  it('passes on the service error when more comes back than was shipped', async () => {
    returnService.registerReturns.mockRejectedValue(
      new AppError(400, 'VALIDATION_ERROR', 'Line 1 of ORD-2026-000102 (SKU02LW): only 4 can still be returned'),
    );

    const response = await post('ORD-2026-000102', [{ line_number: 1, quantity: 9, condition: 'SELLABLE' }]);

    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe('Line 1 of ORD-2026-000102 (SKU02LW): only 4 can still be returned');
  });

  it('returns 400 VALIDATION_ERROR for a condition that is not SELLABLE or WRITTEN_OFF', async () => {
    const response = await post('ORD-2026-000102', [{ line_number: 1, quantity: 1, condition: 'BROKEN' }]);

    expect(response.status).toBe(400);
    expect(returnService.registerReturns).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR for a quantity of 0', async () => {
    const response = await post('ORD-2026-000102', [{ line_number: 1, quantity: 0, condition: 'SELLABLE' }]);

    expect(response.status).toBe(400);
  });

  it('returns 400 VALIDATION_ERROR for the same line twice with the same condition', async () => {
    const response = await post('ORD-2026-000102', [
      { line_number: 1, quantity: 1, condition: 'SELLABLE' },
      { line_number: 1, quantity: 1, condition: 'SELLABLE' },
    ]);

    expect(response.status).toBe(400);
  });

  it('returns 400 VALIDATION_ERROR without returned products', async () => {
    const response = await post('ORD-2026-000102', []);

    expect(response.status).toBe(400);
  });
});
