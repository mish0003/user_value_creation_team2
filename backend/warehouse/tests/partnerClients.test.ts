import { describe, it, expect, vi, afterEach } from 'vitest';
import { postEnvelope } from '../src/services/partnerClients.js';

// Replace fetch with a fake that answers like a partner service and remembers what we sent
function fakeFetch(status: number, answer: object | null) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(answer ? JSON.stringify(answer) : null, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

// A stored outbox message: the full envelope, sent exactly as it was saved (S3-13)
const payload = JSON.stringify({
  meta: { message_id: '0b1c7d2e-1f00-4a4b-9c3d-2e1f00a4b9c3', message_type: 'create_booking', source: 'warehouse', sent_at: '2026-12-16T20:00:00.000Z', version: 1 },
  data: { order_number: 'ORD-2026-000101', leg: 'warehouse_to_printing', product_type: 'Mug', size: 'L', weight_kg: 0.9 },
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('postEnvelope', () => {
  it('posts the stored envelope unchanged and returns the data of the answer', async () => {
    const fetchMock = fakeFetch(201, { data: { shipment_id: 'SHP-000312', leg: 'warehouse_to_printing', status: 'booked' } });

    const result = await postEnvelope('http://localhost:3005/api/bookings', payload);

    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3005/api/bookings');
    expect(fetchMock.mock.calls[0][1].method).toBe('POST');
    expect(fetchMock.mock.calls[0][1].body).toBe(payload); // the same meta.message_id on every retry
    expect(result).toEqual({ error: null, answer: { shipment_id: 'SHP-000312', leg: 'warehouse_to_printing', status: 'booked' } });
  });

  it('counts 409 as delivered: the partner already has this message', async () => {
    fakeFetch(409, { error: { code: 'DUPLICATE', message: 'Message was already processed' } });

    expect(await postEnvelope('http://localhost:3003/api/purchase-orders', payload)).toEqual({ error: null, answer: null });
  });

  it('returns the status and the partner message when the partner refuses it', async () => {
    fakeFetch(400, { error: { code: 'VALIDATION_ERROR', message: 'weight_kg is required' } });

    expect(await postEnvelope('http://localhost:3005/api/bookings', payload)).toEqual({ error: 'HTTP 400: weight_kg is required', answer: null });
  });

  it('returns only the status for an error answer without a JSON body', async () => {
    fakeFetch(500, null);

    expect(await postEnvelope('http://localhost:3006/api/events', payload)).toEqual({ error: 'HTTP 500', answer: null });
  });

  it('returns the reason when the partner cannot be reached, without throwing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fetch failed')));

    expect(await postEnvelope('http://localhost:3006/api/events', payload)).toEqual({ error: 'fetch failed', answer: null });
  });
});
