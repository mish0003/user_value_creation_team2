import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  bookShipment,
  postEnvelope,
  NO_SIZE,
} from '../src/services/partnerClients.js';

// A complete print job with a delivery address
const job = {
  id: 3,
  orderNumber: 'ORD-2026-000102',
  productType: 'Mug',
  size: 'L',
  quantity: 1,
  recipientName: 'Fiona de Vries',
  street: 'Edisonweg',
  houseNumber: '4',
  postalCode: '4382 NW',
  city: 'Vlissingen',
  country: 'NL',
};

// Replace fetch with a fake that answers like a partner service and remembers what we sent
function fakeFetch(status: number, answer: object) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(answer), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

// What our code sent in the last fetch call, as an object
function sentBody(fetchMock: ReturnType<typeof vi.fn>) {
  return JSON.parse(fetchMock.mock.calls[0][1].body);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('bookShipment', () => {
  it('sends a create_booking message in the contract format and returns the shipment_id', async () => {
    const fetchMock = fakeFetch(201, { data: { shipment_id: 'SHP-000312', status: 'booked' } });

    const shipmentId = await bookShipment([job]);

    expect(shipmentId).toBe('SHP-000312');
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3005/api/bookings');
    const body = sentBody(fetchMock);
    expect(body.meta.message_type).toBe('create_booking');
    expect(body.meta.source).toBe('printing');
    expect(body.data).toMatchObject({
      order_number: 'ORD-2026-000102',
      product_type: 'Mug',
      size: 'L',
      weight_kg: 0.8,
      delivery_address: { recipient_name: 'Fiona de Vries', postal_code: '4382 NW' },
    });
  });

  it('books a product without a size as "one size", because DHL requires a size', async () => {
    const fetchMock = fakeFetch(201, { data: { shipment_id: 'SHP-000313', status: 'booked' } });

    await bookShipment([{ ...job, size: null }]);

    expect(sentBody(fetchMock).data.size).toBe(NO_SIZE);
  });

  // US-PR-09: one package for the whole order
  it('books a mixed order as one package with all product types and the total weight', async () => {
    const fetchMock = fakeFetch(201, { data: { shipment_id: 'SHP-000320', status: 'booked' } });

    await bookShipment([
      { ...job, id: 4, quantity: 2 }, // 2 mugs = 1.6 kg
      { ...job, id: 5, productType: 'T-shirt', size: 'M' }, // unknown weight = 1.0 kg
    ]);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(sentBody(fetchMock).data).toMatchObject({
      order_number: 'ORD-2026-000102',
      product_type: 'Mug, T-shirt',
      size: 'L, M',
      weight_kg: 2.6,
    });
  });

  it('throws a readable error when DHL answers with an error', async () => {
    fakeFetch(400, { error: { code: 'VALIDATION_ERROR', message: 'size is missing' } });

    await expect(bookShipment([job])).rejects.toThrow('400 size is missing');
  });
});

describe('postEnvelope (#288, the outbox sender)', () => {
  const message = '{"meta":{"message_id":"a"},"data":{}}';

  it('sends the saved message exactly as it is, and gives null when it was delivered', async () => {
    const fetchMock = fakeFetch(202, {});

    const error = await postEnvelope('http://controltower:3006/api/events', message);

    expect(error).toBeNull();
    expect(fetchMock.mock.calls[0][1].body).toBe(message);
  });

  it('counts 409 as delivered: the control tower already has this message', async () => {
    fakeFetch(409, { error: { message: 'duplicate' } });

    expect(await postEnvelope('http://controltower:3006/api/events', message)).toBeNull();
  });

  it('gives the reason when the control tower answers with an error', async () => {
    fakeFetch(500, { error: { message: 'database locked' } });

    expect(await postEnvelope('http://controltower:3006/api/events', message)).toBe('HTTP 500: database locked');
  });

  it('gives the reason instead of crashing when the control tower cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fetch failed')));

    expect(await postEnvelope('http://controltower:3006/api/events', message)).toBe('fetch failed');
  });
});
