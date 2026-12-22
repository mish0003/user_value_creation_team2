import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeContents, estimateWeightKg, getDhlBookingsUrl, HONG_KONG_SUPPLIER_ADDRESS, WAREHOUSE_ADDRESS } from '../src/lib/dhl.js';
import { bookingData, hasDhlBooking } from '../src/services/dhlClient.js';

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

describe('bookingData', () => {
  it('books leg hk_to_warehouse with the PO number, contents, weight and both addresses', () => {
    expect(bookingData(request)).toEqual({
      order_number: 'PO-2026-000045',
      leg: 'hk_to_warehouse',
      product_type: 'Blanks: SKU02LW × 200, SKU01SB × 100',
      size: 'L',
      weight_kg: 150,
      pickup_address: HONG_KONG_SUPPLIER_ADDRESS,
      delivery_address: WAREHOUSE_ADDRESS,
    });
  });
});

// Before the outbox sends a booking, it asks DHL whether the purchase order already has one (S3-17)
describe('hasDhlBooking', () => {
  it('asks DHL for the hk_to_warehouse shipments of the purchase order', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { shipments: [{ shipment_id: 'SHP-000313' }] } }), { status: 200 }));

    expect(await hasDhlBooking('PO-2026-000045')).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe('http://dhl:3005/api/shipments?order_number=PO-2026-000045&leg=hk_to_warehouse');
  });

  it('is false when DHL has no booking for it yet', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { shipments: [] } }), { status: 200 }));
    expect(await hasDhlBooking('PO-2026-000045')).toBe(false);
  });

  it('throws when DHL answers with an error or cannot be reached', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 500 }));
    await expect(hasDhlBooking('PO-2026-000045')).rejects.toThrow('HTTP 500');
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(hasDhlBooking('PO-2026-000045')).rejects.toThrow('fetch failed');
  });
});
