import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { db } = vi.hoisted(() => ({
  db: {
    outboxMessage: {
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findMany: vi.fn(),
    },
  },
}));

vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));

import {
  CLAIM_MS,
  OutboxService,
  PARTNER_TIMEOUT_MS,
  postEnvelope,
  targetUrl,
} from '../src/services/OutboxService.js';

const ctMsg = {
  id: 1,
  target: 'controltower',
  messageType: 'picked_up',
  payload: '{"meta":{"message_id":"msg-1"},"data":{"shipment_id":"SHP-000312"}}',
};

const printingMsg = {
  id: 2,
  target: 'printing',
  messageType: 'blanks_ready',
  payload: '{"meta":{"message_id":"msg-2"},"data":{"order_number":"ORD-2026-000123"}}',
};

function fakeFetch(status: number, body: unknown = {}) {
  const mock = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

beforeEach(() => {
  vi.resetAllMocks();
  db.outboxMessage.updateMany.mockResolvedValue({ count: 1 });
  vi.stubEnv('CONTROLTOWER_URL', 'http://controltower:3006');
  vi.stubEnv('PRINTING_URL', 'http://printing:3004');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('targetUrl', () => {
  it('resolves controltower and printing endpoints', () => {
    expect(targetUrl('controltower')).toBe('http://controltower:3006/api/events');
    expect(targetUrl('printing')).toBe('http://printing:3004/api/print-jobs/blanks-ready');
  });

  it('throws on unknown target', () => {
    expect(() => targetUrl('warehouse')).toThrow('Unknown outbox target: warehouse');
  });
});

describe('postEnvelope', () => {
  it('returns null when partner accepts the message', async () => {
    const fetchMock = fakeFetch(202, { data: { ok: true } });

    const error = await postEnvelope('http://controltower:3006/api/events', ctMsg.payload);

    expect(error).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      'http://controltower:3006/api/events',
      expect.objectContaining({
        method: 'POST',
        body: ctMsg.payload,
      }),
    );
  });

  it('treats 409 as already delivered', async () => {
    fakeFetch(409, { error: { message: 'duplicate message_id' } });

    const error = await postEnvelope('http://controltower:3006/api/events', ctMsg.payload);
    expect(error).toBeNull();
  });

  it('returns an error message on 500 or network failure', async () => {
    fakeFetch(500, { error: { message: 'db locked' } });
    expect(await postEnvelope('http://controltower:3006/api/events', ctMsg.payload)).toBe('HTTP 500: db locked');

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fetch failed')));
    expect(await postEnvelope('http://controltower:3006/api/events', ctMsg.payload)).toBe('fetch failed');
  });
});

describe('OutboxService.save', () => {
  it('saves the full JSON envelope with meta.message_id generated once and claims it for immediate delivery', async () => {
    const before = Date.now();
    db.outboxMessage.create.mockImplementation(async ({ data }) => ({ id: 5, ...data }));

    const row = await new OutboxService().save('controltower', 'picked_up', {
      order_number: 'ORD-2026-000123',
      shipment_id: 'SHP-000312',
    });

    const parsed = JSON.parse(row.payload);
    expect(row.target).toBe('controltower');
    expect(row.messageType).toBe('picked_up');
    expect(db.outboxMessage.create.mock.calls[0][0].data.claimedUntil.getTime()).toBeGreaterThanOrEqual(
      before + CLAIM_MS,
    );
    expect(parsed.meta).toMatchObject({
      message_type: 'picked_up',
      source: 'dhl',
      version: 1,
    });
    expect(typeof parsed.meta.message_id).toBe('string');
    expect(parsed.data).toEqual({
      order_number: 'ORD-2026-000123',
      shipment_id: 'SHP-000312',
    });
  });
});

describe('OutboxService.deliverNow', () => {
  it('sends already-claimed messages directly without re-claiming', async () => {
    fakeFetch(202, {});

    const results = await new OutboxService().deliverNow([ctMsg]);

    expect(results).toEqual([
      { target: 'controltower', message_type: 'picked_up', delivered: true, error: null },
    ]);
    expect(db.outboxMessage.updateMany).not.toHaveBeenCalled();
    expect(db.outboxMessage.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: {
        attempts: { increment: 1 },
        sentAt: expect.any(Date),
        lastError: null,
        claimedUntil: null,
      },
    });
  });
});

describe('OutboxService.deliver', () => {
  it('claims the row, sends it, and marks sentAt on success', async () => {
    fakeFetch(202, {});
    const before = Date.now();

    const results = await new OutboxService().deliver([ctMsg]);

    expect(results).toEqual([
      { target: 'controltower', message_type: 'picked_up', delivered: true, error: null },
    ]);
    const claimCall = db.outboxMessage.updateMany.mock.calls[0][0];
    expect(claimCall.where).toEqual({
      id: 1,
      sentAt: null,
      OR: [{ claimedUntil: null }, { claimedUntil: { lt: expect.any(Date) } }],
    });
    expect(claimCall.data.claimedUntil.getTime()).toBeGreaterThanOrEqual(before + CLAIM_MS);
    expect(db.outboxMessage.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: {
        attempts: { increment: 1 },
        sentAt: expect.any(Date),
        lastError: null,
        claimedUntil: null,
      },
    });
  });

  it('keeps a failed message unsent with lastError and continues to the next message', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);

    const results = await new OutboxService().deliver([ctMsg, printingMsg]);

    expect(results).toEqual([
      { target: 'controltower', message_type: 'picked_up', delivered: false, error: 'fetch failed' },
      { target: 'printing', message_type: 'blanks_ready', delivered: true, error: null },
    ]);
    expect(db.outboxMessage.update).toHaveBeenNthCalledWith(1, {
      where: { id: 1 },
      data: {
        attempts: { increment: 1 },
        lastError: 'fetch failed',
        claimedUntil: null,
      },
    });
    errorSpy.mockRestore();
  });

  it('skips a message already claimed or sent by another sender', async () => {
    const fetchMock = fakeFetch(200, {});
    db.outboxMessage.updateMany.mockResolvedValue({ count: 0 });

    const results = await new OutboxService().deliver([ctMsg]);

    expect(results).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.outboxMessage.update).not.toHaveBeenCalled();
  });

  it('holds claims longer than the HTTP timeout', () => {
    expect(CLAIM_MS).toBeGreaterThan(PARTNER_TIMEOUT_MS);
  });
});

describe('OutboxService.deliverPending and startRetrying', () => {
  it('resends unsent messages oldest first', async () => {
    db.outboxMessage.findMany.mockResolvedValue([ctMsg]);
    const fetchMock = fakeFetch(202, {});

    await new OutboxService().deliverPending();

    expect(db.outboxMessage.findMany).toHaveBeenCalledWith({
      where: { sentAt: null },
      orderBy: { id: 'asc' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('runs immediately on start and retries on the interval', async () => {
    vi.useFakeTimers();
    db.outboxMessage.findMany.mockResolvedValue([]);

    const stop = new OutboxService().startRetrying(10_000);
    await vi.advanceTimersByTimeAsync(25_000);
    stop();

    expect(db.outboxMessage.findMany).toHaveBeenCalledTimes(3);
  });
});
