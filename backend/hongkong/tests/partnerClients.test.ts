import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendPoDispatched } from '../src/services/partnerClients.js';

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  vi.stubEnv('CONTROLTOWER_URL', 'http://controltower:3006/api');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const notice = {
  messageId: 'b3f1c2e4-7a9d-4c1e-9f0a-2d6e8b5c4a11',
  poNumber: 'PO-2026-000045',
  dispatchedAt: new Date('2026-11-29T10:00:00Z'),
  eta: '2026-12-14',
  lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 200 }],
};

describe('sendPoDispatched', () => {
  it('sends po_dispatched to the control tower in the contract format, with the stored message_id', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { event_id: 1 } }), { status: 202 }));

    await sendPoDispatched(notice);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://controltower:3006/api/events');
    const body = JSON.parse(init.body);
    expect(body.meta).toMatchObject({ message_id: notice.messageId, message_type: 'po_dispatched', source: 'hongkong', version: 1 });
    expect(body.data).toEqual({
      po_number: 'PO-2026-000045',
      lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 200 }],
      dispatched_at: '2026-11-29T10:00:00.000Z',
      eta: '2026-12-14T00:00:00Z',
    });
  });

  it('throws the control tower error message', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { message: 'One or more fields are missing' } }), { status: 400 }));
    await expect(sendPoDispatched(notice)).rejects.toThrow('400 One or more fields are missing');
  });

  it('throws when the control tower cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(sendPoDispatched(notice)).rejects.toThrow('fetch failed');
  });
});
