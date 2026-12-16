import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// #288: the outbox. A fake database and a fake sender, so the test needs no SQLite and no control tower.
const { db, postEnvelope } = vi.hoisted(() => ({
  db: { outboxMessage: { create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() } },
  postEnvelope: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/partnerClients.js', () => ({ postEnvelope, PARTNER_TIMEOUT_MS: 5000 }));
import { CLAIM_MS, OutboxService, targetUrl } from '../src/services/OutboxService.js';

const printStarted = { id: 1, target: 'controltower', messageType: 'print_started', payload: '{"meta":{"message_id":"a"}}' };
const printed = { id: 2, target: 'controltower', messageType: 'printed', payload: '{"meta":{"message_id":"b"}}' };

beforeEach(() => {
  vi.resetAllMocks();
  db.outboxMessage.updateMany.mockResolvedValue({ count: 1 }); // the claim succeeds unless a test says otherwise
  vi.stubEnv('CONTROLTOWER_URL', 'http://controltower:3006/api');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('targetUrl', () => {
  it('sends events to the control tower', () => {
    expect(targetUrl('controltower')).toBe('http://controltower:3006/api/events');
  });
});

describe('OutboxService.save', () => {
  it('saves the full message with its meta before anything is sent', async () => {
    db.outboxMessage.create.mockImplementation(async ({ data }) => ({ id: 7, ...data }));

    const row = await new OutboxService().save('print_started', { order_number: 'ORD-2026-000102' });

    const message = JSON.parse(row.payload);
    expect(row).toMatchObject({ target: 'controltower', messageType: 'print_started' });
    expect(message.meta).toMatchObject({ message_type: 'print_started', source: 'printing', version: 1 });
    expect(message.meta.message_id).toEqual(expect.any(String)); // made once, so every retry sends the same id
    expect(message.data).toEqual({ order_number: 'ORD-2026-000102' });
    expect(postEnvelope).not.toHaveBeenCalled();
  });

  it('claims the new message for the caller, so the retry timer does not take it first (review #289)', async () => {
    db.outboxMessage.create.mockImplementation(async ({ data }) => ({ id: 7, ...data }));
    const before = Date.now();

    await new OutboxService().save('print_started', { order_number: 'ORD-2026-000102' });

    const saved = db.outboxMessage.create.mock.calls[0][0].data;
    expect(saved.claimedUntil.getTime()).toBeGreaterThanOrEqual(before + CLAIM_MS);
  });

  it('saves in the transaction it is given, so the event and the status change are saved together (review #289)', async () => {
    const transaction = { outboxMessage: { create: vi.fn().mockResolvedValue({ id: 8 }) } };

    await new OutboxService().save('printed', { order_number: 'ORD-2026-000102' }, transaction as never);

    expect(transaction.outboxMessage.create).toHaveBeenCalledOnce();
    expect(db.outboxMessage.create).not.toHaveBeenCalled(); // not the normal database
  });
});

describe('OutboxService.deliverNow', () => {
  it('sends a message that was just saved, without claiming it again', async () => {
    postEnvelope.mockResolvedValue(null);

    const delivered = await new OutboxService().deliverNow(printStarted);

    expect(db.outboxMessage.updateMany).not.toHaveBeenCalled(); // save() already claimed it
    expect(postEnvelope).toHaveBeenCalledWith('http://controltower:3006/api/events', printStarted.payload);
    expect(delivered).toBe(true);
  });

  it('gives false when the control tower is down; the message stays for the retry timer', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    postEnvelope.mockResolvedValue('fetch failed');

    const delivered = await new OutboxService().deliverNow(printStarted);

    expect(db.outboxMessage.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { attempts: { increment: 1 }, lastError: 'fetch failed', claimedUntil: null }, // free for the timer again
    });
    expect(delivered).toBe(false);
    logger.mockRestore();
  });
});

describe('OutboxService.deliver', () => {
  it('marks a delivered message as sent', async () => {
    postEnvelope.mockResolvedValue(null);

    const delivered = await new OutboxService().deliver([printStarted]);

    expect(postEnvelope).toHaveBeenCalledWith('http://controltower:3006/api/events', printStarted.payload);
    expect(db.outboxMessage.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { attempts: { increment: 1 }, sentAt: expect.any(Date), lastError: null, claimedUntil: null },
    });
    expect(delivered).toEqual([true]);
  });

  it('keeps a failed message unsent with the reason, and goes on with the next one', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    postEnvelope.mockResolvedValueOnce('fetch failed').mockResolvedValueOnce(null);

    const delivered = await new OutboxService().deliver([printStarted, printed]);

    expect(db.outboxMessage.update).toHaveBeenNthCalledWith(1, {
      where: { id: 1 },
      data: { attempts: { increment: 1 }, lastError: 'fetch failed', claimedUntil: null },
    });
    expect(delivered).toEqual([false, true]);
    logger.mockRestore();
  });

  it('claims a message before sending it: only when it is unsent and nobody else holds it', async () => {
    postEnvelope.mockResolvedValue(null);
    const before = Date.now();

    await new OutboxService().deliver([printed]);

    const claim = db.outboxMessage.updateMany.mock.calls[0][0];
    expect(claim.where).toEqual({ id: 2, sentAt: null, OR: [{ claimedUntil: null }, { claimedUntil: { lt: expect.any(Date) } }] });
    expect(claim.data.claimedUntil.getTime()).toBeGreaterThanOrEqual(before + CLAIM_MS);
    expect(db.outboxMessage.updateMany.mock.invocationCallOrder[0]).toBeLessThan(postEnvelope.mock.invocationCallOrder[0]);
  });

  it('skips a message that was delivered meanwhile or that is being sent right now', async () => {
    db.outboxMessage.updateMany.mockResolvedValue({ count: 0 });

    const delivered = await new OutboxService().deliver([printStarted]);

    expect(postEnvelope).not.toHaveBeenCalled();
    expect(db.outboxMessage.update).not.toHaveBeenCalled();
    expect(delivered).toEqual([]);
  });

  it('holds a claim longer than one send can take', () => {
    expect(CLAIM_MS).toBeGreaterThan(5000);
  });
});

describe('OutboxService.deliverPending', () => {
  it('resends every unsent message, oldest first', async () => {
    db.outboxMessage.findMany.mockResolvedValue([printStarted]);
    postEnvelope.mockResolvedValue(null);

    await new OutboxService().deliverPending();

    expect(db.outboxMessage.findMany).toHaveBeenCalledWith({ where: { sentAt: null }, orderBy: { id: 'asc' } });
    expect(postEnvelope).toHaveBeenCalledWith('http://controltower:3006/api/events', printStarted.payload);
  });

  it('retries automatically on an interval', async () => {
    vi.useFakeTimers();
    db.outboxMessage.findMany.mockResolvedValue([]);
    const stop = new OutboxService().startRetrying(10_000);

    await vi.advanceTimersByTimeAsync(25_000);
    stop();

    // Once straight away (messages left over from before a restart), then at 10 and 20 seconds
    expect(db.outboxMessage.findMany).toHaveBeenCalledTimes(3);
  });
});
