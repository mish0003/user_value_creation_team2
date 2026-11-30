import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { sendPoDispatched, type PoDispatchedNotice } from '../src/services/controlTowerClient.js';

const notice: PoDispatchedNotice = {
  messageId: 'b3f1c2e4-7a9d-4c1e-9f0a-2d6e8b5c4a11',
  poNumber: 'PO-2026-000045',
  asnNumber: 'ASN-000002',
  dispatchedAt: new Date('2026-11-28T11:00:00Z'),
  eta: '2026-12-12',
  lines: [
    { lineNumber: 1, sku: 'SKU02LW', quantity: 200 },
    { lineNumber: 2, sku: 'SKU01SB', quantity: 100 },
  ],
};

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('CONTROLTOWER_URL', 'http://controltower:3006/api');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('sendPoDispatched', () => {
  it('posts po_dispatched in the meta/data format to the control tower', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { event_id: 1 } }), { status: 202 }));

    await sendPoDispatched(notice);

    const [url, options] = fetchMock.mock.calls[0];
    const body = JSON.parse(options.body);
    expect(url).toBe('http://controltower:3006/api/events');
    expect(options.method).toBe('POST');
    expect(body.meta).toMatchObject({ message_type: 'po_dispatched', source: 'hongkong', version: 1 });
    expect(body.data).toEqual({
      po_number: 'PO-2026-000045',
      asn_number: 'ASN-000002',
      lines: [
        { line_number: 1, sku: 'SKU02LW', quantity: 200 },
        { line_number: 2, sku: 'SKU01SB', quantity: 100 },
      ],
      dispatched_at: '2026-11-28T11:00:00.000Z',
      eta: '2026-12-12',
    });
  });

  // CT-23: a message that is sent again keeps its original message_id
  it('uses the stored message_id, so a resend has the same id', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 202 }));

    await sendPoDispatched(notice);
    await sendPoDispatched(notice);

    const ids = fetchMock.mock.calls.map(([, options]) => JSON.parse(options.body).meta.message_id);
    expect(ids).toEqual([notice.messageId, notice.messageId]);
  });

  // E4: the control tower rejects the event
  it('throws with the error message when the control tower answers 400', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'VALIDATION_ERROR', message: 'Unknown event type' } }), { status: 400 }),
    );

    await expect(sendPoDispatched(notice)).rejects.toThrow('400 Unknown event type');
  });

  // E3: the control tower cannot be reached
  it('throws when the control tower cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    await expect(sendPoDispatched(notice)).rejects.toThrow('fetch failed');
  });
});
