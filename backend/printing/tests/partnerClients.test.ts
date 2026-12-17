import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  bookingData,
  findCustomerShipment,
  postBooking,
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

// S3-19: the booking data is made once and saved in the outbox; the outbox sends it later
describe('bookingData', () => {
  it('makes the create_booking data in the contract format', () => {
    expect(bookingData([job])).toMatchObject({
      order_number: 'ORD-2026-000102',
      product_type: 'Mug',
      size: 'L',
      weight_kg: 0.8,
      delivery_address: { recipient_name: 'Fiona de Vries', postal_code: '4382 NW' },
    });
  });

  it('books a product without a size as "one size", because DHL requires a size', () => {
    expect(bookingData([{ ...job, size: null }]).size).toBe(NO_SIZE);
  });

  // US-PR-09: one package for the whole order
  it('books a mixed order as one package with all product types and the total weight', () => {
    const data = bookingData([
      { ...job, id: 4, quantity: 2 }, // 2 mugs = 1.6 kg
      { ...job, id: 5, productType: 'T-shirt', size: 'M' }, // unknown weight = 1.0 kg
    ]);

    expect(data).toMatchObject({
      order_number: 'ORD-2026-000102',
      product_type: 'Mug, T-shirt',
      size: 'L, M',
      weight_kg: 2.6,
    });
  });
});

// S3-19: asked before every send, so DHL never gets the same booking twice
describe('findCustomerShipment', () => {
  it('asks DHL for the shipment to the customer of this order and gives its shipment_id', async () => {
    const fetchMock = fakeFetch(200, { data: { shipments: [{ shipment_id: 'SHP-000312' }] } });

    const answer = await findCustomerShipment('ORD-2026-000102');

    expect(answer).toEqual({ shipmentId: 'SHP-000312', error: null });
    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://localhost:3005/api/shipments?order_number=ORD-2026-000102&leg=print_to_customer',
    );
  });

  it('gives no shipment and no error when DHL has none yet', async () => {
    fakeFetch(200, { data: { shipments: [] } });

    expect(await findCustomerShipment('ORD-2026-000102')).toEqual({ shipmentId: null, error: null });
  });

  it('gives the reason instead of crashing when DHL cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fetch failed')));

    expect(await findCustomerShipment('ORD-2026-000102')).toEqual({ shipmentId: null, error: 'fetch failed' });
  });
});

describe('postBooking', () => {
  const payload = '{"meta":{"message_id":"c","message_type":"create_booking"},"data":{}}';

  it('sends the saved booking exactly as it is and gives the shipment_id', async () => {
    const fetchMock = fakeFetch(201, { data: { shipment_id: 'SHP-000312', status: 'booked' } });

    const answer = await postBooking(payload);

    expect(answer).toEqual({ shipmentId: 'SHP-000312', error: null });
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3005/api/bookings');
    expect(fetchMock.mock.calls[0][1].body).toBe(payload); // the same text, and so the same message_id, on every retry
  });

  it('gives a readable reason when DHL answers with an error', async () => {
    fakeFetch(400, { error: { code: 'VALIDATION_ERROR', message: 'size is missing' } });

    expect(await postBooking(payload)).toEqual({ shipmentId: null, error: 'HTTP 400: size is missing' });
  });

  it('gives the reason instead of crashing when DHL cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fetch failed')));

    expect(await postBooking(payload)).toEqual({ shipmentId: null, error: 'fetch failed' });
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
