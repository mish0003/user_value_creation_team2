import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the real services with fake ones, so the endpoint tests need no SQLite database.
// The service itself is tested in ReservationService.test.ts.
const { inventoryService, reservationService } = vi.hoisted(() => ({
  inventoryService: { getProducts: vi.fn(), getProductBySku: vi.fn() },
  reservationService: {
    reserveOrder: vi.fn(),
    releaseReservation: vi.fn(),
    getReservations: vi.fn(),
    sendOrderToPrint: vi.fn(),
  },
}));
vi.mock('../src/services/index.js', () => ({ inventoryService, reservationService }));

import { app } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';

// Rows shaped like the database returns them
const mug = {
  id: 3, sku: 'SKU02LW', productName: 'Mug', size: 'L', colour: 'White', unitPriceCents: 1295, onProductList: true,
  quantityOnHand: 40, quantityReserved: 2, quantityInTransit: 0, quantityHongKong: 200,
  reorderPoint: 20, reorderQuantity: 200, updatedAt: new Date('2026-11-29T10:00:00Z'),
};
const reservation = {
  reservationRef: 'RES-000001', orderNumber: 'ORD-2026-000101', lineNumber: 1, quantity: 2, status: 'reserved',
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
    reservationService.releaseReservation.mockResolvedValue(undefined);

    const response = await fetch(`${baseUrl}/api/reservations/RES-000001`, { method: 'DELETE' });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(reservationService.releaseReservation).toHaveBeenCalledWith('RES-000001');
  });

  it('returns 409 INVALID_STATUS when the blanks were already picked', async () => {
    reservationService.releaseReservation.mockRejectedValue(new AppError(409, 'INVALID_STATUS', 'already picked'));

    const response = await fetch(`${baseUrl}/api/reservations/RES-000002`, { method: 'DELETE' });

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('INVALID_STATUS');
  });
});

describe('POST /api/orders/:order_number/sent-to-print', () => {
  it('returns the picked lines and no warning when both partners were told', async () => {
    reservationService.sendOrderToPrint.mockResolvedValue({
      reservations: [{ ...reservation, status: 'picked' }],
      printingNotified: true,
      controlTowerNotified: true,
    });

    const response = await post('/api/orders/ORD-2026-000101/sent-to-print', { data: { operator_id: 'Jan de Vries' } });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(reservationService.sendOrderToPrint).toHaveBeenCalledWith('ORD-2026-000101', 'Jan de Vries');
    expect(body.data.reservations[0].status).toBe('picked');
    expect(body.data).toMatchObject({ printing_notified: true, control_tower_notified: true, warning: null });
  });

  it('returns a warning when a partner could not be reached', async () => {
    reservationService.sendOrderToPrint.mockResolvedValue({
      reservations: [],
      printingNotified: false,
      printingError: '404 Not Found',
      controlTowerNotified: true,
    });

    const body = await (await post('/api/orders/ORD-2026-000101/sent-to-print')).json();

    expect(reservationService.sendOrderToPrint).toHaveBeenCalledWith('ORD-2026-000101', null);
    expect(body.data.printing_notified).toBe(false);
    expect(body.data.warning).toBe('Blanks picked, but printing was not told (404 Not Found)');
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
