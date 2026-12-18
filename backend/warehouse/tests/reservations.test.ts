import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the real services with fake ones, so the endpoint tests need no SQLite database.
// The service itself is tested in ReservationService.test.ts.
const { inventoryService, reservationService, stockAlertService, stockCorrectionService, reorderSettingsService } = vi.hoisted(() => ({
  inventoryService: { getProducts: vi.fn(), getProductBySku: vi.fn(), getStockBySku: vi.fn() },
  reservationService: {
    reserveOrder: vi.fn(),
    releaseReservation: vi.fn(),
    getReservations: vi.fn(),
    sendOrderToPrint: vi.fn(),
  },
  stockAlertService: { checkLowStock: vi.fn(), getAlerts: vi.fn() },
  stockCorrectionService: { correctStock: vi.fn() },
  reorderSettingsService: { updateReorderSettings: vi.fn() },
}));
vi.mock('../src/services/index.js', () => ({
  inventoryService, reservationService, stockAlertService, stockCorrectionService, purchaseOrderService: {}, reorderSettingsService,
}));

import { app } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';

// Rows shaped like the database returns them
const mug = {
  id: 3, sku: 'SKU02LW', productName: 'Mug', size: 'L', colour: 'White', unitPriceCents: 1295, onProductList: true,
  quantityOnHand: 40, quantityReserved: 2, quantityInTransit: 0, quantityHongKong: 200,
  reorderPoint: 20, reorderQuantity: 200, updatedAt: new Date('2026-11-29T10:00:00Z'),
};
const reservation = {
  reservationRef: 'RES-000001', orderNumber: 'ORD-2026-000101', lineNumber: 1, stockId: 3, quantity: 2, status: 'reserved',
  updatedAt: new Date('2026-11-29T10:00:00Z'), stock: { sku: 'SKU02LW' },
};

// A valid POST /api/reservations body (contracts.md 5.1)
const reservationRequest = {
  meta: { message_type: 'create_reservation', source: 'webshop' },
  data: { order_number: 'ORD-2026-000200', lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 2 }] },
};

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
});

function post(path: string, body?: unknown) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('GET /api/stock', () => {
  it('returns the full stock picture with the re-order flag', async () => {
    inventoryService.getProducts.mockResolvedValue([
      mug,
      { ...mug, sku: 'SKU03MP', quantityOnHand: 8, quantityReserved: 0, reorderPoint: 15 },
    ]);

    const response = await fetch(`${baseUrl}/api/stock`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meta.message_type).toBe('stock_list');
    expect(body.data.stock[0]).toMatchObject({
      sku: 'SKU02LW', quantity_on_hand: 40, quantity_reserved: 2, available_quantity: 38,
      quantity_in_transit: 0, quantity_hong_kong: 200, quantity_owned: 240, reorder_point: 20, below_reorder_point: false, on_product_list: true,
    });
    expect(body.data.stock[1]).toMatchObject({ sku: 'SKU03MP', available_quantity: 8, below_reorder_point: true });
    expect(body.data.stock[0].low_stock_alert_open).toBe(false);
  });

  it('marks a SKU with an open low-stock alert (US-WH-07)', async () => {
    inventoryService.getProducts.mockResolvedValue([{ ...mug, alerts: [{ id: 7 }] }]);

    const body = await (await fetch(`${baseUrl}/api/stock`)).json();

    expect(body.data.stock[0].low_stock_alert_open).toBe(true);
  });
  it('shows SKUs that are not on the product list too, marked as such', async () => {
    inventoryService.getProducts.mockResolvedValue([{ ...mug, sku: 'SKU09XX', onProductList: false }]);

    const body = await (await fetch(`${baseUrl}/api/stock`)).json();

    expect(body.data.stock[0]).toMatchObject({ sku: 'SKU09XX', on_product_list: false });
  });
});

describe('GET /api/stock/availability', () => {
  it('returns the available quantity and the shortfall without reserving anything', async () => {
    inventoryService.getProductBySku.mockResolvedValue(mug);

    const response = await fetch(`${baseUrl}/api/stock/availability?sku=SKU02LW&quantity=40`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toEqual({ sku: 'SKU02LW', requested: 40, available_quantity: 38, shortfall: 2 });
    expect(reservationService.reserveOrder).not.toHaveBeenCalled();
  });

  it('returns shortfall 0 when there is enough stock', async () => {
    inventoryService.getProductBySku.mockResolvedValue(mug);

    const body = await (await fetch(`${baseUrl}/api/stock/availability?sku=SKU02LW&quantity=5`)).json();

    expect(body.data).toEqual({ sku: 'SKU02LW', requested: 5, available_quantity: 38, shortfall: 0 });
  });

  it.each([
    ['without a quantity', 'sku=SKU02LW'],
    ['without a SKU', 'quantity=1'],
  ])('returns 400 VALIDATION_ERROR %s', async (_name, query) => {
    const response = await fetch(`${baseUrl}/api/stock/availability?${query}`);

    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 400 VALIDATION_ERROR for a SKU in the wrong format, without looking it up', async () => {
    const response = await fetch(`${baseUrl}/api/stock/availability?sku=sku2lw&quantity=1`);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.details[0].field).toBe('sku');
    expect(inventoryService.getProductBySku).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR when quantity is not a positive whole number', async () => {
    const response = await fetch(`${baseUrl}/api/stock/availability?sku=SKU02LW&quantity=0`);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details[0].field).toBe('quantity');
  });

  it('returns 404 NOT_FOUND for a SKU that is not on the product list', async () => {
    inventoryService.getProductBySku.mockResolvedValue({ ...mug, sku: 'SKU09XX', onProductList: false });

    const response = await fetch(`${baseUrl}/api/stock/availability?sku=SKU09XX&quantity=1`);

    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe('NOT_FOUND');
  });

  it('returns 404 NOT_FOUND for an unknown SKU', async () => {
    inventoryService.getProductBySku.mockResolvedValue(null);

    const response = await fetch(`${baseUrl}/api/stock/availability?sku=SKU99XX&quantity=1`);

    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe('NOT_FOUND');
  });
});

describe('POST /api/stock/corrections', () => {
  // A valid stock correction body: the counted stock of the mugs in Middelburg
  const correction = (data: Record<string, unknown>) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ meta: { message_type: 'stock_correction', source: 'warehouse' }, data }),
  });

  beforeEach(() => {
    stockCorrectionService.correctStock.mockResolvedValue({ stockId: 3, previousQuantityOnHand: 40, quantityOnHand: 20, quantityChange: -20 });
    stockAlertService.checkLowStock.mockResolvedValue([{ stockId: 3, sku: 'SKU02LW', action: 'open_alert', controlTowerNotified: true }]);
    inventoryService.getStockBySku.mockResolvedValue({ ...mug, quantityOnHand: 20, alerts: [{ id: 7 }] });
  });

  it('corrects the stock and answers with the new stock row, so the overview updates at once', async () => {
    const response = await fetch(`${baseUrl}/api/stock/corrections`, correction({ sku: 'SKU02LW', quantity_on_hand: 20, operator_id: 'Jan de Vries' }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meta.message_type).toBe('stock_correction');
    expect(stockCorrectionService.correctStock).toHaveBeenCalledWith('SKU02LW', 20, 'Jan de Vries');
    expect(body.data.stock).toMatchObject({
      sku: 'SKU02LW', quantity_on_hand: 20, available_quantity: 18, below_reorder_point: true, low_stock_alert_open: true,
    });
    expect(body.data).toMatchObject({ previous_quantity_on_hand: 40, quantity_change: -20 });
  });

  it('reports that the control tower alert was closed when the correction brings the stock back', async () => {
    stockAlertService.checkLowStock.mockResolvedValue([{ stockId: 3, sku: 'SKU02LW', action: 'resolve_alert', controlTowerNotified: true }]);

    const body = await (await fetch(`${baseUrl}/api/stock/corrections`, correction({ sku: 'SKU02LW', quantity_on_hand: 40 }))).json();

    expect(body.data).toMatchObject({ low_stock_message_sent: false, low_stock_resolved_sent: true, warning: null });
  });

  it('warns when the control tower has not been told yet that the stock is back', async () => {
    stockAlertService.checkLowStock.mockResolvedValue([
      { stockId: 3, sku: 'SKU02LW', action: 'resolve_alert', controlTowerNotified: false, controlTowerError: 'fetch failed' },
    ]);

    const body = await (await fetch(`${baseUrl}/api/stock/corrections`, correction({ sku: 'SKU02LW', quantity_on_hand: 40 }))).json();

    expect(body.data.warning).toBe('Stock corrected, but the control tower has not been told yet that the stock is back (fetch failed); the warehouse keeps trying');
  });

  it('reports the updated numbers as a sent low-stock message while the SKU stays below', async () => {
    stockAlertService.checkLowStock.mockResolvedValue([{ stockId: 3, sku: 'SKU02LW', action: 'update_alert', controlTowerNotified: true }]);

    const body = await (await fetch(`${baseUrl}/api/stock/corrections`, correction({ sku: 'SKU02LW', quantity_on_hand: 10 }))).json();

    expect(body.data.low_stock_message_sent).toBe(true);
  });

  it('runs the low-stock check for the corrected SKU and reports that the message was sent', async () => {
    const body = await (await fetch(`${baseUrl}/api/stock/corrections`, correction({ sku: 'SKU02LW', quantity_on_hand: 20 }))).json();

    expect(stockAlertService.checkLowStock).toHaveBeenCalledWith([3], { reportChanges: true });
    expect(body.data).toMatchObject({ low_stock_message_sent: true, low_stock_resolved_sent: false, warning: null });
    expect(stockCorrectionService.correctStock).toHaveBeenCalledWith('SKU02LW', 20, null);
  });

  it('reports no message when the stock stays at or above the reorder point', async () => {
    stockAlertService.checkLowStock.mockResolvedValue([{ stockId: 3, sku: 'SKU02LW', action: 'none' }]);

    const body = await (await fetch(`${baseUrl}/api/stock/corrections`, correction({ sku: 'SKU02LW', quantity_on_hand: 35 }))).json();

    expect(body.data).toMatchObject({ low_stock_message_sent: false, warning: null });
  });

  it('still answers 200 with a warning when the control tower could not be reached', async () => {
    stockAlertService.checkLowStock.mockResolvedValue([
      { stockId: 3, sku: 'SKU02LW', action: 'open_alert', controlTowerNotified: false, controlTowerError: 'connect ECONNREFUSED' },
    ]);

    const response = await fetch(`${baseUrl}/api/stock/corrections`, correction({ sku: 'SKU02LW', quantity_on_hand: 20 }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.low_stock_message_sent).toBe(false);
    expect(body.data.warning).toBe('Stock corrected, but the control tower has not been told about the low stock yet (connect ECONNREFUSED); the warehouse keeps trying');
  });

  it('still answers 200 with a warning when the low-stock check fails', async () => {
    stockAlertService.checkLowStock.mockRejectedValue(new Error('database is locked'));

    const response = await fetch(`${baseUrl}/api/stock/corrections`, correction({ sku: 'SKU02LW', quantity_on_hand: 20 }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.warning).toBe('Stock corrected, but the low-stock check failed');
  });

  it('returns 409 INSUFFICIENT_STOCK from the service when the quantity is below the reserved stock', async () => {
    stockCorrectionService.correctStock.mockRejectedValue(
      new AppError(409, 'INSUFFICIENT_STOCK', 'SKU02LW cannot be corrected to 1: 2 are reserved for orders'),
    );

    const response = await fetch(`${baseUrl}/api/stock/corrections`, correction({ sku: 'SKU02LW', quantity_on_hand: 1 }));
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(stockAlertService.checkLowStock).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR for a negative quantity', async () => {
    const response = await fetch(`${baseUrl}/api/stock/corrections`, correction({ sku: 'SKU02LW', quantity_on_hand: -1 }));

    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
    expect(stockCorrectionService.correctStock).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR for a quantity that is not a whole number', async () => {
    const response = await fetch(`${baseUrl}/api/stock/corrections`, correction({ sku: 'SKU02LW', quantity_on_hand: 2.5 }));

    expect(response.status).toBe(400);
  });

  it('returns 400 VALIDATION_ERROR for a SKU in the wrong format', async () => {
    const response = await fetch(`${baseUrl}/api/stock/corrections`, correction({ sku: 'mug', quantity_on_hand: 5 }));

    expect(response.status).toBe(400);
    expect(stockCorrectionService.correctStock).not.toHaveBeenCalled();
  });
});

describe('PUT /api/stock/:sku/reorder-settings', () => {
  // New reorder settings for the mugs, as the control tower sends them (US-CT-04)
  const change = (data: Record<string, unknown>, sku = 'SKU02LW') => fetch(`${baseUrl}/api/stock/${sku}/reorder-settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ meta: { message_type: 'reorder_settings', source: 'controltower' }, data }),
  });

  beforeEach(() => {
    reorderSettingsService.updateReorderSettings.mockResolvedValue({ stockId: 3, previousReorderPoint: 20, previousReorderQuantity: 200 });
    stockAlertService.checkLowStock.mockResolvedValue([{ stockId: 3, sku: 'SKU02LW', action: 'none' }]);
    inventoryService.getStockBySku.mockResolvedValue({ ...mug, reorderPoint: 30, reorderQuantity: 250 });
  });

  it('saves the new values for a supervisor and answers with the updated stock row', async () => {
    const response = await change({ reorder_point: 30, reorder_quantity: 250, role: 'supervisor' });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meta.message_type).toBe('reorder_settings_changed');
    expect(reorderSettingsService.updateReorderSettings).toHaveBeenCalledWith('SKU02LW', 30, 250);
    expect(body.data.stock).toMatchObject({ sku: 'SKU02LW', reorder_point: 30, reorder_quantity: 250, available_quantity: 38 });
    expect(body.data).toMatchObject({ previous_reorder_point: 20, previous_reorder_quantity: 200, low_stock_message_sent: false, warning: null });
  });

  it('runs the low-stock check with the new values straight away', async () => {
    stockAlertService.checkLowStock.mockResolvedValue([{ stockId: 3, sku: 'SKU02LW', action: 'open_alert', controlTowerNotified: true }]);

    const body = await (await change({ reorder_point: 50, reorder_quantity: 250, role: 'supervisor' })).json();

    expect(stockAlertService.checkLowStock).toHaveBeenCalledWith([3], { reportChanges: true });
    expect(body.data.low_stock_message_sent).toBe(true);
  });

  it('still answers 200 with a warning when the control tower could not be told', async () => {
    stockAlertService.checkLowStock.mockResolvedValue([
      { stockId: 3, sku: 'SKU02LW', action: 'open_alert', controlTowerNotified: false, controlTowerError: 'fetch failed' },
    ]);

    const response = await change({ reorder_point: 50, reorder_quantity: 250, role: 'supervisor' });

    expect(response.status).toBe(200);
    expect((await response.json()).data.warning)
      .toBe('Reorder settings saved, but the control tower has not been told about the low stock yet (fetch failed); the warehouse keeps trying');
  });

  it('returns 403 FORBIDDEN for an operator and changes nothing', async () => {
    const response = await change({ reorder_point: 30, reorder_quantity: 250, role: 'operator' });
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body.error).toEqual({ code: 'FORBIDDEN', message: 'Only a supervisor can change the reorder point and reorder quantity' });
    expect(reorderSettingsService.updateReorderSettings).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR without a role', async () => {
    const response = await change({ reorder_point: 30, reorder_quantity: 250 });

    expect(response.status).toBe(400);
    expect(reorderSettingsService.updateReorderSettings).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR for a reorder quantity of 0', async () => {
    const response = await change({ reorder_point: 30, reorder_quantity: 0, role: 'supervisor' });

    expect(response.status).toBe(400);
  });

  it('returns 400 VALIDATION_ERROR for a negative reorder point', async () => {
    const response = await change({ reorder_point: -1, reorder_quantity: 250, role: 'supervisor' });

    expect(response.status).toBe(400);
  });

  it('accepts a reorder point of 0 (never re-order)', async () => {
    const response = await change({ reorder_point: 0, reorder_quantity: 250, role: 'supervisor' });

    expect(response.status).toBe(200);
  });

  it('returns 400 VALIDATION_ERROR for a SKU in the wrong format', async () => {
    const response = await change({ reorder_point: 30, reorder_quantity: 250, role: 'supervisor' }, 'mug');

    expect(response.status).toBe(400);
    expect(reorderSettingsService.updateReorderSettings).not.toHaveBeenCalled();
  });
});

describe('POST /api/reservations', () => {
  it('returns 201 with a reservation_ref per line', async () => {
    reservationService.reserveOrder.mockResolvedValue([reservation]);

    const response = await post('/api/reservations', reservationRequest);
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(reservationService.reserveOrder).toHaveBeenCalledWith('ORD-2026-000200', reservationRequest.data.lines);
    expect(body.meta.message_type).toBe('reservation_created');
    expect(body.data).toEqual({
      order_number: 'ORD-2026-000200',
      reservations: [{ line_number: 1, reservation_ref: 'RES-000001', sku: 'SKU02LW', quantity: 2 }],
    });
  });

  // US-WH-07: after the answer, the reserved SKUs get the low-stock check
  it('runs the low-stock check for the reserved SKUs after answering', async () => {
    reservationService.reserveOrder.mockResolvedValue([reservation]);
    stockAlertService.checkLowStock.mockResolvedValue([]);

    const response = await post('/api/reservations', reservationRequest);

    expect(response.status).toBe(201);
    await vi.waitFor(() => expect(stockAlertService.checkLowStock).toHaveBeenCalledWith([3]));
  });

  it('still answers 201 when the low-stock check fails', async () => {
    reservationService.reserveOrder.mockResolvedValue([reservation]);
    stockAlertService.checkLowStock.mockRejectedValue(new Error('database is locked'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await post('/api/reservations', reservationRequest);

    expect(response.status).toBe(201);
    await vi.waitFor(() => expect(consoleError).toHaveBeenCalled());
    consoleError.mockRestore();
  });

  it('returns 409 INSUFFICIENT_STOCK with the shortage per SKU (contracts.md 2)', async () => {
    reservationService.reserveOrder.mockRejectedValue(
      new AppError(409, 'INSUFFICIENT_STOCK', 'Not enough stock for SKU02LW', [{ sku: 'SKU02LW', requested: 50, available: 38 }]),
    );

    const response = await post('/api/reservations', reservationRequest);
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.meta.message_type).toBe('error');
    expect(body.error).toEqual({
      code: 'INSUFFICIENT_STOCK',
      message: 'Not enough stock for SKU02LW',
      details: [{ sku: 'SKU02LW', requested: 50, available: 38 }],
    });
  });

  it.each([
    ['a wrong order number', { ...reservationRequest.data, order_number: '123' }],
    ['no lines', { ...reservationRequest.data, lines: [] }],
    ['a quantity of 0', { ...reservationRequest.data, lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 0 }] }],
    ['a SKU in the wrong format', { ...reservationRequest.data, lines: [{ line_number: 1, sku: 'MUG-L-WHITE', quantity: 1 }] }],
    ['the same line number twice', {
      ...reservationRequest.data,
      lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 1 }, { line_number: 1, sku: 'SKU01MW', quantity: 1 }],
    }],
  ])('returns 400 VALIDATION_ERROR for %s', async (_name, data) => {
    const response = await post('/api/reservations', { meta: reservationRequest.meta, data });

    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
    expect(reservationService.reserveOrder).not.toHaveBeenCalled();
  });
});

describe('GET /api/reservations', () => {
  it('returns the reservation status of one order', async () => {
    reservationService.getReservations.mockResolvedValue([reservation]);

    const response = await fetch(`${baseUrl}/api/reservations?order_number=ORD-2026-000101`);
    const body = await response.json();

    expect(reservationService.getReservations).toHaveBeenCalledWith('ORD-2026-000101');
    expect(body.data.reservations).toEqual([{
      reservation_ref: 'RES-000001', order_number: 'ORD-2026-000101', line_number: 1,
      sku: 'SKU02LW', quantity: 2, status: 'reserved', updated_at: '2026-11-29T10:00:00.000Z',
    }]);
  });

  it('returns 404 NOT_FOUND for an order without reservations', async () => {
    reservationService.getReservations.mockResolvedValue([]);

    const response = await fetch(`${baseUrl}/api/reservations?order_number=ORD-2026-000999`);

    expect(response.status).toBe(404);
  });

  it('returns all reservations when no order number is given (warehouse page)', async () => {
    reservationService.getReservations.mockResolvedValue([reservation]);

    const response = await fetch(`${baseUrl}/api/reservations`);

    expect(response.status).toBe(200);
    expect(reservationService.getReservations).toHaveBeenCalledWith(undefined);
  });
});

describe('DELETE /api/reservations/:reservation_ref', () => {
  it('returns 204 without a body', async () => {
    reservationService.releaseReservation.mockResolvedValue(3);

    const response = await fetch(`${baseUrl}/api/reservations/RES-000001`, { method: 'DELETE' });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(reservationService.releaseReservation).toHaveBeenCalledWith('RES-000001');
  });

  // US-WH-07: released stock may bring the SKU back above its reorder point, which resolves the alert
  it('runs the low-stock check for the released SKU', async () => {
    reservationService.releaseReservation.mockResolvedValue(3);
    stockAlertService.checkLowStock.mockResolvedValue([]);

    await fetch(`${baseUrl}/api/reservations/RES-000001`, { method: 'DELETE' });

    await vi.waitFor(() => expect(stockAlertService.checkLowStock).toHaveBeenCalledWith([3]));
  });

  it('runs no check when nothing was released (already released before)', async () => {
    reservationService.releaseReservation.mockResolvedValue(null);

    await fetch(`${baseUrl}/api/reservations/RES-000001`, { method: 'DELETE' });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stockAlertService.checkLowStock).not.toHaveBeenCalled();
  });

  it('returns 409 INVALID_STATUS when the blanks were already picked', async () => {
    reservationService.releaseReservation.mockRejectedValue(new AppError(409, 'INVALID_STATUS', 'already picked'));

    const response = await fetch(`${baseUrl}/api/reservations/RES-000002`, { method: 'DELETE' });

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('INVALID_STATUS');
  });
});

describe('POST /api/orders/:order_number/sent-to-print', () => {
  it('returns the picked lines, the DHL shipment and no warning when both partners were told', async () => {
    reservationService.sendOrderToPrint.mockResolvedValue({
      reservations: [{ ...reservation, status: 'picked' }],
      dhlBooked: true,
      dhlShipmentId: 'SHP-000312',
      controlTowerNotified: true,
    });

    const response = await post('/api/orders/ORD-2026-000101/sent-to-print', { data: { operator_id: 'Jan de Vries' } });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(reservationService.sendOrderToPrint).toHaveBeenCalledWith('ORD-2026-000101', 'Jan de Vries');
    expect(body.data.reservations[0].status).toBe('picked');
    expect(body.data).toMatchObject({ dhl_booked: true, dhl_shipment_id: 'SHP-000312', control_tower_notified: true, warning: null });
  });

  it('returns a warning when a partner could not be reached yet', async () => {
    reservationService.sendOrderToPrint.mockResolvedValue({
      reservations: [],
      dhlBooked: false,
      dhlError: 'fetch failed',
      dhlRetrying: true,
      controlTowerNotified: true,
    });

    const body = await (await post('/api/orders/ORD-2026-000101/sent-to-print')).json();

    expect(reservationService.sendOrderToPrint).toHaveBeenCalledWith('ORD-2026-000101', null);
    expect(body.data).toMatchObject({ dhl_booked: false, dhl_shipment_id: null });
    expect(body.data.warning).toBe('Blanks picked, but DHL is not booked yet (fetch failed); the warehouse keeps trying');
  });

  it('says DHL was not booked, without retrying, when a product has no weight', async () => {
    reservationService.sendOrderToPrint.mockResolvedValue({
      reservations: [],
      dhlBooked: false,
      dhlError: 'the weight of a product in this order is not set',
      dhlRetrying: false,
      controlTowerNotified: true,
    });

    const body = await (await post('/api/orders/ORD-2026-000101/sent-to-print')).json();

    expect(body.data.warning).toBe('Blanks picked, but DHL was not booked (the weight of a product in this order is not set)');
  });

  it('returns 400 VALIDATION_ERROR for a wrong order number', async () => {
    const response = await post('/api/orders/ORDER-1/sent-to-print');

    expect(response.status).toBe(400);
    expect(reservationService.sendOrderToPrint).not.toHaveBeenCalled();
  });

  it('returns 409 DUPLICATE when the order was already sent to print', async () => {
    reservationService.sendOrderToPrint.mockRejectedValue(new AppError(409, 'DUPLICATE', 'already sent to print'));

    const response = await post('/api/orders/ORD-2026-000102/sent-to-print');

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('DUPLICATE');
  });
});

describe('GET /api/alerts', () => {
  const alert = {
    id: 7, alertType: 'LOW_STOCK', severity: 'WARNING', isResolved: false,
    message: 'Available stock of SKU02LW (19) is below its reorder point (20)',
    createdAt: new Date('2026-12-02T18:00:00Z'), stock: { sku: 'SKU02LW' },
  };

  it('returns the alerts in snake_case', async () => {
    stockAlertService.getAlerts.mockResolvedValue([alert]);

    const body = await (await fetch(`${baseUrl}/api/alerts`)).json();

    expect(stockAlertService.getAlerts).toHaveBeenCalledWith(false);
    expect(body.data.alerts).toEqual([{
      alert_id: 7, sku: 'SKU02LW', alert_type: 'LOW_STOCK', severity: 'WARNING',
      message: 'Available stock of SKU02LW (19) is below its reorder point (20)',
      is_resolved: false, created_at: '2026-12-02T18:00:00.000Z',
    }]);
  });

  it('returns only open alerts with ?open=true', async () => {
    stockAlertService.getAlerts.mockResolvedValue([]);

    await fetch(`${baseUrl}/api/alerts?open=true`);

    expect(stockAlertService.getAlerts).toHaveBeenCalledWith(true);
  });

  it('returns 400 VALIDATION_ERROR for a wrong open value', async () => {
    const response = await fetch(`${baseUrl}/api/alerts?open=maybe`);

    expect(response.status).toBe(400);
  });
});
