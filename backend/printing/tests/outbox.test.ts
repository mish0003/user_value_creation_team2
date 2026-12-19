import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// #288: the outbox. A fake database and a fake sender, so the test needs no SQLite and no control tower.
const { db, postEnvelope, findCustomerShipment, postBooking } = vi.hoisted(() => {
  const db = {
    outboxMessage: { create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
    printJob: { findMany: vi.fn(), updateMany: vi.fn() }, // S3-19: the jobs that get the shipment number
    // $transaction runs the callback with the same fake database, like a real transaction would
    $transaction: async (callback: (tx: unknown) => unknown) => callback(db),
  };
  return { db, postEnvelope: vi.fn(), findCustomerShipment: vi.fn(), postBooking: vi.fn() };
});
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/partnerClients.js', () => ({
  postEnvelope,
  findCustomerShipment,
  postBooking,
  PARTNER_TIMEOUT_MS: 5000,
}));
import { CLAIM_MS, OutboxService, targetUrl } from '../src/services/OutboxService.js';

const printStarted = { id: 1, target: 'controltower', messageType: 'print_started', payload: '{"meta":{"message_id":"a"}}' };
const printed = { id: 2, target: 'controltower', messageType: 'printed', payload: '{"meta":{"message_id":"b"}}' };

beforeEach(() => {
  vi.resetAllMocks();
  db.outboxMessage.updateMany.mockResolvedValue({ count: 1 }); // the claim succeeds unless a test says otherwise
  vi.stubEnv('CONTROLTOWER_URL', 'http://controltower:3006/api');
  vi.stubEnv('DHL_URL', 'http://dhl:3005/api');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('targetUrl', () => {
  it('sends events to the control tower', () => {
    expect(targetUrl('controltower')).toBe('http://controltower:3006/api/events');
  });

  it('sends bookings to DHL (S3-19)', () => {
    expect(targetUrl('dhl')).toBe('http://dhl:3005/api/bookings');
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

// S3-19: the DHL booking goes through the outbox, like the control tower events
describe('OutboxService – DHL booking (S3-19)', () => {
  const booking = {
    id: 5,
    target: 'dhl',
    messageType: 'create_booking',
    payload: '{"meta":{"message_id":"c"},"data":{"order_number":"ORD-2026-000102"}}',
  };

  beforeEach(() => {
    // Unless a test says otherwise: DHL has no shipment yet, books it, and the order has 2 printed jobs
    findCustomerShipment.mockResolvedValue({ shipmentId: null, error: null });
    postBooking.mockResolvedValue({ shipmentId: 'SHP-000312', error: null });
    db.printJob.findMany.mockResolvedValue([{ id: 3 }, { id: 4 }]);
    db.outboxMessage.create.mockImplementation(async ({ data }) => ({ id: 9, ...data }));
    postEnvelope.mockResolvedValue(null);
  });

  it('books at DHL, gives the printed jobs the shipment number, and only then tells the control tower (BR4)', async () => {
    const result = await new OutboxService().deliverBookingNow(booking);

    expect(result).toEqual({ shipmentId: 'SHP-000312', controlTowerNotified: true });
    expect(postBooking).toHaveBeenCalledWith(booking.payload); // the saved text, so every retry is the same message
    expect(db.outboxMessage.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { attempts: { increment: 1 }, sentAt: expect.any(Date), lastError: null, claimedUntil: null },
    });
    expect(db.printJob.updateMany).toHaveBeenCalledWith({ where: { id: { in: [3, 4] } }, data: { shipmentId: 'SHP-000312' } });
    // One "printed" event for the whole order (US-PR-09), saved in the outbox and sent after the booking
    const printedEvent = db.outboxMessage.create.mock.calls[0][0].data;
    expect(printedEvent).toMatchObject({ target: 'controltower', messageType: 'printed' });
    expect(JSON.parse(printedEvent.payload).data).toEqual({ order_number: 'ORD-2026-000102', print_job_ids: [3, 4] });
    expect(postEnvelope).toHaveBeenCalledWith('http://controltower:3006/api/events', printedEvent.payload);
    expect(postBooking.mock.invocationCallOrder[0]).toBeLessThan(postEnvelope.mock.invocationCallOrder[0]);
  });

  it('keeps the booking for the retry and tells the control tower nothing when DHL is down', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    findCustomerShipment.mockResolvedValue({ shipmentId: null, error: 'fetch failed' });

    const result = await new OutboxService().deliverBookingNow(booking);

    expect(result).toEqual({ shipmentId: null, controlTowerNotified: false });
    expect(postBooking).not.toHaveBeenCalled(); // we could not check DHL first, so we do not book blind
    expect(db.outboxMessage.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { attempts: { increment: 1 }, lastError: 'fetch failed', claimedUntil: null }, // free for the timer again
    });
    expect(db.printJob.updateMany).not.toHaveBeenCalled();
    expect(postEnvelope).not.toHaveBeenCalled(); // BR4: no "printed" event without a booking
    logger.mockRestore();
  });

  it('keeps the booking for the retry when DHL answers with an error', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    postBooking.mockResolvedValue({ shipmentId: null, error: 'HTTP 500: database locked' });

    const result = await new OutboxService().deliverBookingNow(booking);

    expect(result.shipmentId).toBeNull();
    expect(db.outboxMessage.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { attempts: { increment: 1 }, lastError: 'HTTP 500: database locked', claimedUntil: null },
    });
    expect(postEnvelope).not.toHaveBeenCalled();
    logger.mockRestore();
  });

  // DHL has no duplicate check: if DHL booked it last time but its answer was lost, we must not book again
  it('uses the shipment DHL already has instead of booking the order twice', async () => {
    findCustomerShipment.mockResolvedValue({ shipmentId: 'SHP-000311', error: null });

    const result = await new OutboxService().deliverBookingNow(booking);

    expect(postBooking).not.toHaveBeenCalled();
    expect(result.shipmentId).toBe('SHP-000311');
    expect(db.printJob.updateMany).toHaveBeenCalledWith({ where: { id: { in: [3, 4] } }, data: { shipmentId: 'SHP-000311' } });
  });

  it('saves no second "printed" event when the jobs already have their shipment number', async () => {
    db.printJob.findMany.mockResolvedValue([]); // nothing left without a shipment

    const result = await new OutboxService().deliverBookingNow(booking);

    expect(result).toEqual({ shipmentId: 'SHP-000312', controlTowerNotified: true });
    expect(db.outboxMessage.create).not.toHaveBeenCalled();
    expect(postEnvelope).not.toHaveBeenCalled();
  });

  it('is booked by the retry timer once DHL is back', async () => {
    db.outboxMessage.findMany.mockResolvedValue([booking]);

    const delivered = await new OutboxService().deliverPending();

    expect(delivered).toEqual([true]);
    expect(postBooking).toHaveBeenCalledOnce();
    expect(db.printJob.updateMany).toHaveBeenCalledWith({ where: { id: { in: [3, 4] } }, data: { shipmentId: 'SHP-000312' } });
  });
});
