import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { db, postEnvelope } = vi.hoisted(() => ({
  db: { outboxMessage: { update: vi.fn(), findMany: vi.fn() } },
  postEnvelope: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/partnerClients.js', () => ({ postEnvelope }));
import { OutboxService, targetUrl } from '../src/services/OutboxService.js';

const printJob = { id: 1, target: 'printing', messageType: 'create_print_job', payload: '{"meta":{"message_id":"a"}}' };
const orderCreated = { id: 2, target: 'controltower', messageType: 'order_created', payload: '{"meta":{"message_id":"b"}}' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('PRINTING_URL', 'http://printing:3004/api');
  vi.stubEnv('CONTROLTOWER_URL', 'http://controltower:3006/api');
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('targetUrl', () => {
  it('sends print jobs to printing and events to the control tower', () => {
    expect(targetUrl('printing')).toBe('http://printing:3004/api/print-jobs');
    expect(targetUrl('controltower')).toBe('http://controltower:3006/api/events');
  });
});

describe('OutboxService.deliver', () => {
  it('marks a delivered message as sent', async () => {
    postEnvelope.mockResolvedValue(null);

    const results = await new OutboxService().deliver([orderCreated]);

    expect(postEnvelope).toHaveBeenCalledWith('http://controltower:3006/api/events', orderCreated.payload);
    expect(db.outboxMessage.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { attempts: { increment: 1 }, sentAt: expect.any(Date), lastError: null },
    });
    expect(results).toEqual([{ target: 'controltower', message_type: 'order_created', delivered: true, error: null }]);
  });

  it('keeps a failed message unsent with the reason, and goes on with the next one', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    postEnvelope.mockResolvedValueOnce('HTTP 404: Endpoint not found').mockResolvedValueOnce(null);

    const results = await new OutboxService().deliver([printJob, orderCreated]);

    expect(db.outboxMessage.update).toHaveBeenNthCalledWith(1, {
      where: { id: 1 },
      data: { attempts: { increment: 1 }, lastError: 'HTTP 404: Endpoint not found' },
    });
    expect(results.map((r) => r.delivered)).toEqual([false, true]);
    logger.mockRestore();
  });

  it('never sends the same message twice at the same time', async () => {
    let finish: (value: null) => void = () => {};
    postEnvelope.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const service = new OutboxService();

    const first = service.deliver([printJob]);
    const second = await service.deliver([printJob]);
    finish(null);
    await first;

    expect(second).toEqual([]);
    expect(postEnvelope).toHaveBeenCalledTimes(1);
  });
});

describe('OutboxService.deliverPending', () => {
  it('resends every unsent message, oldest first', async () => {
    db.outboxMessage.findMany.mockResolvedValue([printJob]);
    postEnvelope.mockResolvedValue(null);

    await new OutboxService().deliverPending();

    expect(db.outboxMessage.findMany).toHaveBeenCalledWith({ where: { sentAt: null }, orderBy: { id: 'asc' } });
    expect(postEnvelope).toHaveBeenCalledWith('http://printing:3004/api/print-jobs', printJob.payload);
  });

  it('retries automatically on an interval', async () => {
    vi.useFakeTimers();
    db.outboxMessage.findMany.mockResolvedValue([]);
    const stop = new OutboxService().startRetrying(10_000);

    await vi.advanceTimersByTimeAsync(25_000);
    stop();

    expect(db.outboxMessage.findMany).toHaveBeenCalledTimes(2);
  });
});
