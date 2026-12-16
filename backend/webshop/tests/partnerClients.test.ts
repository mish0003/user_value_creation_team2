import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchAvailableQuantity, fetchProducts, getControlTowerOrder, postEnvelope, releaseReservation, reserveStock } from '../src/services/partnerClients.js';
import { AppError } from '../src/lib/errors.js';

// Replace fetch, so the tests never call a real warehouse
const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  vi.stubEnv('WAREHOUSE_URL', 'http://warehouse:3002/api');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function answer(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const mug = { sku: 'SKU02LW', name: 'Mug', size: 'L', colour: 'White', unit_price_cents: 1295, available_quantity: 40 };

describe('fetchProducts', () => {
  it('reads data.products from GET /products', async () => {
    fetchMock.mockResolvedValue(answer(200, { meta: {}, data: { products: [mug] } }));
    expect(await fetchProducts()).toEqual([mug]);
    expect(fetchMock.mock.calls[0][0]).toBe('http://warehouse:3002/api/products');
  });

  it('throws 502 WAREHOUSE_UNAVAILABLE when the warehouse cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(fetchProducts()).rejects.toMatchObject({ status: 502, code: 'WAREHOUSE_UNAVAILABLE' });
  });

  it('throws 502 when the warehouse answers with an error', async () => {
    fetchMock.mockResolvedValue(answer(500, { error: { message: 'boom' } }));
    await expect(fetchProducts()).rejects.toMatchObject({ status: 502, message: expect.stringContaining('boom') });
  });
});

describe('fetchAvailableQuantity (US-WS-08)', () => {
  it('asks GET /stock/availability and returns the available quantity, reserving nothing', async () => {
    fetchMock.mockResolvedValue(answer(200, { meta: {}, data: { sku: 'SKU02LW', requested: 5, available_quantity: 3, shortfall: 2 } }));
    expect(await fetchAvailableQuantity('SKU02LW', 5)).toBe(3);
    expect(fetchMock.mock.calls[0][0]).toBe('http://warehouse:3002/api/stock/availability?sku=SKU02LW&quantity=5');
    expect(fetchMock.mock.calls[0][1].method).toBeUndefined();
  });

  it('counts a product that is not on the product list (404) as 0 available', async () => {
    fetchMock.mockResolvedValue(answer(404, { error: { code: 'NOT_FOUND', message: 'SKU SKU99XX is not on the product list' } }));
    expect(await fetchAvailableQuantity('SKU99XX', 1)).toBe(0);
  });

  it('throws 502 when the warehouse is down', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(fetchAvailableQuantity('SKU02LW', 1)).rejects.toMatchObject({ status: 502, code: 'WAREHOUSE_UNAVAILABLE' });
  });
});

describe('reserveStock', () => {
  const lines = [{ line_number: 1, sku: 'SKU02LW', quantity: 2 }];

  it('sends create_reservation and returns the reservations', async () => {
    const reservation = { line_number: 1, reservation_ref: 'RES-000881', sku: 'SKU02LW', quantity: 2 };
    fetchMock.mockResolvedValue(answer(201, { data: { order_number: 'ORD-2026-000104', reservations: [reservation] } }));

    expect(await reserveStock('ORD-2026-000104', lines)).toEqual([reservation]);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://warehouse:3002/api/reservations');
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body);
    expect(body.meta).toMatchObject({ message_type: 'create_reservation', source: 'webshop', version: 1 });
    expect(body.data).toEqual({ order_number: 'ORD-2026-000104', lines });
  });

  it('passes 409 INSUFFICIENT_STOCK on with the shortfall details', async () => {
    const details = [{ sku: 'SKU02LW', requested: 5, available: 3 }];
    fetchMock.mockResolvedValue(answer(409, { error: { code: 'INSUFFICIENT_STOCK', message: 'Not enough stock for SKU02LW', details } }));

    const error = await reserveStock('ORD-2026-000104', lines).catch((e) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 409, code: 'INSUFFICIENT_STOCK', details });
  });

  it('throws 502 when the reservation endpoint does not exist yet', async () => {
    fetchMock.mockResolvedValue(answer(404, { error: { code: 'NOT_FOUND', message: 'Endpoint not found' } }));
    await expect(reserveStock('ORD-2026-000104', lines)).rejects.toMatchObject({ status: 502, code: 'WAREHOUSE_UNAVAILABLE' });
  });
});

describe('releaseReservation', () => {
  it('calls DELETE /reservations/{reservation_ref}', async () => {
    fetchMock.mockResolvedValue(answer(204));
    await releaseReservation('RES-000881');
    expect(fetchMock.mock.calls[0][0]).toBe('http://warehouse:3002/api/reservations/RES-000881');
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
  });

  it('never throws, also when the warehouse is down', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(releaseReservation('RES-000881')).resolves.toBeUndefined();
    logger.mockRestore();
  });
});

describe('postEnvelope', () => {
  it('sends the stored envelope unchanged and reports success', async () => {
    fetchMock.mockResolvedValue(answer(202, { data: { event_id: 1 } }));
    expect(await postEnvelope('http://controltower:3006/api/events', '{"meta":{},"data":{}}')).toBeNull();
    expect(fetchMock.mock.calls[0][1].body).toBe('{"meta":{},"data":{}}');
  });

  it('counts 409 as delivered', async () => {
    fetchMock.mockResolvedValue(answer(409, { error: { code: 'DUPLICATE' } }));
    expect(await postEnvelope('http://printing:3004/api/print-jobs', '{}')).toBeNull();
  });

  it('returns the reason when the partner answers with an error', async () => {
    fetchMock.mockResolvedValue(answer(404, { error: { message: 'Endpoint not found' } }));
    expect(await postEnvelope('http://printing:3004/api/print-jobs', '{}')).toBe('HTTP 404: Endpoint not found');
  });

  it('returns the reason when the partner cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    expect(await postEnvelope('http://printing:3004/api/print-jobs', '{}')).toBe('fetch failed');
  });
});

describe('getControlTowerOrder (US-WS-10)', () => {
  beforeEach(() => {
    vi.stubEnv('CONTROLTOWER_URL', 'http://controltower:3006/api');
  });

  it('reads the status, open exceptions and promised date from GET /orders/{order_number}', async () => {
    fetchMock.mockResolvedValue(answer(200, { meta: {}, data: {
      order_number: 'ORD-2026-000101', customer_type: 'B2C', status: 'in_transit', open_exceptions: ['failed_delivery'],
      promised_delivery_date: '2026-12-03', last_update_at: '2026-12-01T09:00:00.000Z', responsible_partner: 'dhl', eta: null,
    } }));

    expect(await getControlTowerOrder('ORD-2026-000101')).toEqual({
      order_number: 'ORD-2026-000101', status: 'in_transit', open_exceptions: ['failed_delivery'],
      promised_delivery_date: '2026-12-03', last_update_at: '2026-12-01T09:00:00.000Z', eta: null,
    });
    expect(fetchMock.mock.calls[0][0]).toBe('http://controltower:3006/api/orders/ORD-2026-000101');
  });

  it('returns null when the control tower does not know the order', async () => {
    fetchMock.mockResolvedValue(answer(404, { error: { code: 'NOT_FOUND', message: 'Order not found' } }));
    expect(await getControlTowerOrder('ORD-2026-000999')).toBeNull();
  });

  it('throws 502 when the control tower is down', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(getControlTowerOrder('ORD-2026-000101')).rejects.toMatchObject({ status: 502, code: 'CONTROLTOWER_UNAVAILABLE' });
  });
});
