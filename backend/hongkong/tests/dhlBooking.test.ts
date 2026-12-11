import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeContents, estimateWeightKg, getDhlBookingsUrl, HONG_KONG_SUPPLIER_ADDRESS, WAREHOUSE_ADDRESS } from '../src/lib/dhl.js';
import { bookDhlTransport } from '../src/services/dhlClient.js';

// The DHL booking of a dispatched purchase order (leg hk_to_warehouse, DHL story US-LSP-10)
const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  vi.stubEnv('DHL_URL', 'http://dhl:3005');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const request = { poNumber: 'PO-2026-000045', lines: [{ sku: 'SKU02LW', quantity: 200 }, { sku: 'SKU01SB', quantity: 100 }] };

describe('getDhlBookingsUrl', () => {
  it('adds /api when DHL_URL has none, and keeps it when it has', () => {
    expect(getDhlBookingsUrl('http://dhl:3005')).toBe('http://dhl:3005/api/bookings');
    expect(getDhlBookingsUrl('http://dhl:3005/')).toBe('http://dhl:3005/api/bookings');
    expect(getDhlBookingsUrl('http://dhl:3005/api')).toBe('http://dhl:3005/api/bookings');
  });

  it('is null without DHL_URL, so nothing is booked', () => {
    vi.stubEnv('DHL_URL', '');
    expect(getDhlBookingsUrl()).toBeNull();
    expect(getDhlBookingsUrl('')).toBeNull();
  });
});

describe('what DHL gets', () => {
  it('describes the blanks on the shipment', () => {
    expect(describeContents(request.lines)).toBe('Blanks: SKU02LW × 200, SKU01SB × 100');
  });

  it('estimates the weight at 0.5 kg per unit, at least 1 kg', () => {
    expect(estimateWeightKg(request.lines)).toBe(150);
    expect(estimateWeightKg([{ sku: 'SKU02LW', quantity: 1 }])).toBe(1);
  });
});

describe('bookDhlTransport', () => {
  it('books leg hk_to_warehouse with the PO number, contents, weight and both addresses', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { shipment_id: 'SHP-000313', leg: 'hk_to_warehouse', status: 'booked' } }), { status: 201 }));

    expect(await bookDhlTransport(request)).toBe('SHP-000313');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://dhl:3005/api/bookings');
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body);
    expect(body.meta).toMatchObject({ message_type: 'create_booking', source: 'hongkong', version: 1 });
    expect(body.data).toEqual({
      order_number: 'PO-2026-000045',
      leg: 'hk_to_warehouse',
      product_type: 'Blanks: SKU02LW × 200, SKU01SB × 100',
      size: 'L',
      weight_kg: 150,
      pickup_address: HONG_KONG_SUPPLIER_ADDRESS,
      delivery_address: WAREHOUSE_ADDRESS,
    });
  });

  it('gives a readable error when DHL refuses the booking', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { code: 'VALIDATION_ERROR', message: 'Validation failed', details: [{ field: 'data.order_number', message: 'order_number must match ORD-YYYY-NNNNNN' }] } }), { status: 400 }));
    await expect(bookDhlTransport(request)).rejects.toThrow('400 order_number must match ORD-YYYY-NNNNNN');
  });

  it('gives a readable error when DHL cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(bookDhlTransport(request)).rejects.toThrow('fetch failed');
  });

  it('books nothing without DHL_URL', async () => {
    vi.stubEnv('DHL_URL', '');
    expect(await bookDhlTransport(request)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
