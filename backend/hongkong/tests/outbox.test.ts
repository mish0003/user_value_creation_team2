import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The outbox (S3-17), tested like the DHL outbox (backend/dhl/tests/outbox.test.ts)
const { db } = vi.hoisted(() => ({
  db: {
    outboxMessage: {
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findMany: vi.fn(),
    },
    shipment: { updateMany: vi.fn() },
  },
}));

vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));

import { CLAIM_MS, OutboxService, PARTNER_TIMEOUT_MS, postEnvelope, targetUrl } from '../src/services/OutboxService.js';

const notice = {
  id: 1,
  target: 'controltower',
  messageType: 'po_dispatched',
  payload: '{"meta":{"message_id":"msg-1"},"data":{"po_number":"PO-2026-000045"}}',
};

const booking = {
  id: 2,
  target: 'dhl',
  messageType: 'create_booking',
  payload: '{"meta":{"message_id":"msg-2"},"data":{"order_number":"PO-2026-000045"}}',
};

function fakeFetch(status: number, body: unknown = {}) {
  const mock = vi.fn().mockResolvedValue({ ok: status >= 200 && status < 300, status, json: async () => body });
  vi.stubGlobal('fetch', mock);
  return mock;
}

beforeEach(() => {
  vi.resetAllMocks();
  db.outboxMessage.updateMany.mockResolvedValue({ count: 1 });
  db.shipment.updateMany.mockResolvedValue({ count: 1 });
  vi.stubEnv('CONTROLTOWER_URL', 'http://controltower:3006/api');
  vi.stubEnv('DHL_URL', 'http://dhl:3005');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('targetUrl', () => {
  it('sends to the control tower events and to DHL bookings', () => {
    expect(targetUrl('controltower')).toBe('http://controltower:3006/api/events');
    expect(targetUrl('dhl')).toBe('http://dhl:3005/api/bookings');
  });

  it('throws for an unknown target or when DHL_URL is not set', () => {
    expect(() => targetUrl('warehouse')).toThrow('Unknown outbox target: warehouse');
    vi.stubEnv('DHL_URL', '');
    expect(() => targetUrl('dhl')).toThrow('DHL_URL is not set');
  });
});

describe('postEnvelope', () => {
  it('returns null when the partner accepts the message, and sends the saved envelope unchanged', async () => {
    const fetchMock = fakeFetch(202);
    expect(await postEnvelope('http://controltower:3006/api/events', notice.payload)).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      'http://controltower:3006/api/events',
      expect.objectContaining({ method: 'POST', body: notice.payload }),
    );
  });

  it('counts 409 as delivered: the partner already has this message', async () => {
    fakeFetch(409, { error: { message: 'duplicate message_id' } });
    expect(await postEnvelope('http://controltower:3006/api/events', notice.payload)).toBeNull();
  });

  it('returns the reason on an error answer or when the partner cannot be reached', async () => {
    fakeFetch(500, { error: { message: 'db locked' } });
    expect(await postEnvelope('http://controltower:3006/api/events', notice.payload)).toBe('HTTP 500: db locked');

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fetch failed')));
    expect(await postEnvelope('http://controltower:3006/api/events', notice.payload)).toBe('fetch failed');
  });
});

describe('OutboxService.save', () => {
  it('saves the full envelope with a message_id made once, and claims it for sending right away', async () => {
    const before = Date.now();
    db.outboxMessage.create.mockImplementation(async ({ data }) => ({ id: 5, ...data }));

    const row = await new OutboxService().save('controltower', 'customs_hold', { po_number: 'PO-2026-000045' });

    const parsed = JSON.parse(row.payload);
    expect(row).toMatchObject({ target: 'controltower', messageType: 'customs_hold' });
    expect(parsed.meta).toMatchObject({ message_type: 'customs_hold', source: 'hongkong', version: 1 });
    expect(parsed.meta.message_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(parsed.data).toEqual({ po_number: 'PO-2026-000045' });
    expect(db.outboxMessage.create.mock.calls[0][0].data.claimedUntil.getTime()).toBeGreaterThanOrEqual(before + CLAIM_MS);
  });

  it('keeps a given message_id, e.g. the one the shipment stores for po_dispatched', async () => {
    db.outboxMessage.create.mockImplementation(async ({ data }) => ({ id: 6, ...data }));
    const row = await new OutboxService().save('controltower', 'po_dispatched', {}, db as never, 'shipment-message-id');
    expect(JSON.parse(row.payload).meta.message_id).toBe('shipment-message-id');
  });
});

describe('OutboxService.deliverNow', () => {
  it('sends a message it just saved without claiming it again, and marks it sent', async () => {
    fakeFetch(202);

    const results = await new OutboxService().deliverNow([notice]);

    expect(results).toEqual([{ target: 'controltower', message_type: 'po_dispatched', delivered: true, error: null }]);
    expect(db.outboxMessage.updateMany).not.toHaveBeenCalled();
    expect(db.outboxMessage.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { attempts: { increment: 1 }, sentAt: expect.any(Date), lastError: null, claimedUntil: null },
    });
  });
});

describe('OutboxService.deliver', () => {
  it('claims the message, sends it and marks it sent', async () => {
    fakeFetch(202);
    const before = Date.now();

    const results = await new OutboxService().deliver([notice]);

    expect(results).toEqual([{ target: 'controltower', message_type: 'po_dispatched', delivered: true, error: null }]);
    const claim = db.outboxMessage.updateMany.mock.calls[0][0];
    expect(claim.where).toEqual({ id: 1, sentAt: null, OR: [{ claimedUntil: null }, { claimedUntil: { lt: expect.any(Date) } }] });
    expect(claim.data.claimedUntil.getTime()).toBeGreaterThanOrEqual(before + CLAIM_MS);
  });

  it('keeps a failed message unsent with the reason, and goes on with the next one', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn()
        .mockRejectedValueOnce(new Error('fetch failed'))
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ data: { shipments: [] } }) })
        .mockResolvedValueOnce({ ok: true, status: 201, json: async () => ({}) }),
    );

    const results = await new OutboxService().deliver([notice, booking]);

    expect(results).toEqual([
      { target: 'controltower', message_type: 'po_dispatched', delivered: false, error: 'fetch failed' },
      { target: 'dhl', message_type: 'create_booking', delivered: true, error: null },
    ]);
    expect(db.outboxMessage.update).toHaveBeenNthCalledWith(1, {
      where: { id: 1 },
      data: { attempts: { increment: 1 }, lastError: 'fetch failed', claimedUntil: null },
    });
    errorSpy.mockRestore();
  });

  it('skips a message that was sent meanwhile or that another sender holds', async () => {
    const fetchMock = fakeFetch(202);
    db.outboxMessage.updateMany.mockResolvedValue({ count: 0 });

    expect(await new OutboxService().deliver([notice])).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.outboxMessage.update).not.toHaveBeenCalled();
  });

  it('holds a claim longer than one send can take', () => {
    expect(CLAIM_MS).toBeGreaterThan(PARTNER_TIMEOUT_MS);
  });
});

describe('the Hong Kong additions', () => {
  it('marks the shipment\'s dispatch notice as sent when po_dispatched arrives, also on a retry', async () => {
    fakeFetch(202);
    await new OutboxService().deliver([notice]);
    expect(db.shipment.updateMany).toHaveBeenCalledWith({
      where: { poDispatchedMessageId: 'msg-1', poDispatchedSentAt: null },
      data: { poDispatchedSentAt: expect.any(Date) },
    });
  });

  it('does not mark anything when the notice did not arrive', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fakeFetch(500);
    await new OutboxService().deliver([notice]);
    expect(db.shipment.updateMany).not.toHaveBeenCalled();
  });

  it('asks DHL first and does not book again when DHL already has the booking (never booked twice)', async () => {
    const fetchMock = fakeFetch(200, { data: { shipments: [{ shipment_id: 'SHP-000313' }] } });

    const results = await new OutboxService().deliver([booking]);

    expect(results).toEqual([{ target: 'dhl', message_type: 'create_booking', delivered: true, error: null }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('http://dhl:3005/api/shipments?order_number=PO-2026-000045&leg=hk_to_warehouse');
  });

  it('books with DHL when it has no booking yet', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ data: { shipments: [] } }) })
      .mockResolvedValueOnce({ ok: true, status: 201, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);

    await new OutboxService().deliver([booking]);

    expect(fetchMock.mock.calls[1][0]).toBe('http://dhl:3005/api/bookings');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'POST', body: booking.payload });
  });

  it('keeps the booking unsent when DHL cannot be asked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fetch failed')));

    const results = await new OutboxService().deliver([booking]);

    expect(results[0]).toMatchObject({ delivered: false, error: 'fetch failed' });
  });
});

describe('OutboxService.deliverPending and startRetrying', () => {
  it('sends the unsent messages again, oldest first', async () => {
    db.outboxMessage.findMany.mockResolvedValue([notice]);
    const fetchMock = fakeFetch(202);

    await new OutboxService().deliverPending();

    expect(db.outboxMessage.findMany).toHaveBeenCalledWith({ where: { sentAt: null }, orderBy: { id: 'asc' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('runs once at the start and then every interval', async () => {
    vi.useFakeTimers();
    db.outboxMessage.findMany.mockResolvedValue([]);

    const stop = new OutboxService().startRetrying(10_000);
    await vi.advanceTimersByTimeAsync(25_000);
    stop();

    expect(db.outboxMessage.findMany).toHaveBeenCalledTimes(3);
  });
});
