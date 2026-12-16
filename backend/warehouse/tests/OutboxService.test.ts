import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Fake database and fake partners, so the test needs no SQLite and no network (copied from the web shop's test)
const { db, postEnvelope } = vi.hoisted(() => ({
  db: {
    outboxMessage: { update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
    replenishmentOrder: { updateMany: vi.fn() },
  },
  postEnvelope: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/partnerClients.js', () => ({ postEnvelope, PARTNER_TIMEOUT_MS: 5000 }));
import { CLAIM_MS, OutboxService, outboxEntry, targetUrl } from '../src/services/OutboxService.js';

const lowStock = { id: 1, target: 'controltower', messageType: 'low_stock', payload: '{"meta":{"message_id":"a"}}' };
const resolved = { id: 2, target: 'controltower', messageType: 'low_stock_resolved', payload: '{"meta":{"message_id":"b"}}' };
const booking = { id: 3, target: 'dhl', messageType: 'create_booking', payload: '{"meta":{"message_id":"c"}}' };
const purchaseOrder = {
  id: 4, target: 'hongkong', messageType: 'create_purchase_order',
  payload: JSON.stringify({ meta: { message_id: 'd' }, data: { po_number: 'PO-2026-000047', lines: [] } }),
};

const delivered = { error: null, answer: null };

beforeEach(() => {
  vi.resetAllMocks();
  db.outboxMessage.updateMany.mockResolvedValue({ count: 1 }); // the claim succeeds unless a test says otherwise
  vi.stubEnv('CONTROLTOWER_URL', 'http://controltower:3006/api');
  vi.stubEnv('DHL_URL', 'http://dhl:3005/api');
  vi.stubEnv('HONGKONG_URL', 'http://hongkong:3003/api');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('targetUrl', () => {
  it('sends events to the control tower, bookings to DHL and purchase orders to Hong Kong', () => {
    expect(targetUrl('controltower')).toBe('http://controltower:3006/api/events');
    expect(targetUrl('dhl')).toBe('http://dhl:3005/api/bookings');
    expect(targetUrl('hongkong')).toBe('http://hongkong:3003/api/purchase-orders');
  });
});

describe('outboxEntry', () => {
  it('saves the full envelope with a new message_id from the warehouse', () => {
    const entry = outboxEntry('controltower', 'sent_to_print', { order_number: 'ORD-2026-000101' });
    const envelope = JSON.parse(entry.payload);

    expect(entry).toMatchObject({ target: 'controltower', messageType: 'sent_to_print' });
    expect(envelope.meta).toMatchObject({ message_type: 'sent_to_print', source: 'warehouse', version: 1 });
    expect(envelope.meta.message_id).toEqual(expect.any(String));
    expect(envelope.data).toEqual({ order_number: 'ORD-2026-000101' });
  });
});

describe('OutboxService.deliver', () => {
  it('sends the message, marks it as sent and returns the answer of the partner', async () => {
    db.outboxMessage.findMany.mockResolvedValue([booking]);
    postEnvelope.mockResolvedValue({ error: null, answer: { shipment_id: 'SHP-000312' } });

    const results = await new OutboxService().deliver([booking]);

    expect(postEnvelope).toHaveBeenCalledWith('http://dhl:3005/api/bookings', booking.payload);
    expect(db.outboxMessage.update).toHaveBeenCalledWith({
      where: { id: 3 },
      data: { attempts: { increment: 1 }, sentAt: expect.any(Date), lastError: null, claimedUntil: null },
    });
    expect(results).toEqual([
      { id: 3, target: 'dhl', message_type: 'create_booking', delivered: true, error: null, answer: { shipment_id: 'SHP-000312' } },
    ]);
  });

  it('keeps a failed message unsent with the reason, so it is retried', async () => {
    db.outboxMessage.findMany.mockResolvedValueOnce([lowStock]).mockResolvedValueOnce([]);
    postEnvelope.mockResolvedValue({ error: 'fetch failed', answer: null });

    const [result] = await new OutboxService().deliver([lowStock]);

    expect(db.outboxMessage.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { attempts: { increment: 1 }, lastError: 'fetch failed', claimedUntil: null },
    });
    expect(result).toMatchObject({ delivered: false, error: 'fetch failed' });
  });

  it('sends older waiting messages to the same partner first', async () => {
    db.outboxMessage.findMany.mockResolvedValue([lowStock, resolved]);
    postEnvelope.mockResolvedValue(delivered);

    await new OutboxService().deliver([resolved]);

    expect(db.outboxMessage.findMany).toHaveBeenCalledWith({
      where: { sentAt: null, target: { in: ['controltower'] } },
      orderBy: { id: 'asc' },
    });
    expect(postEnvelope.mock.calls.map(([, payload]) => payload)).toEqual([lowStock.payload, resolved.payload]);
  });

  // low_stock_resolved must never arrive before the low_stock it closes
  it('holds back later messages to a partner when an earlier one fails, but goes on with other partners', async () => {
    db.outboxMessage.findMany.mockResolvedValueOnce([lowStock, booking, resolved]).mockResolvedValueOnce([]);
    postEnvelope.mockImplementation(async (url: string) => (url.includes('controltower') ? { error: 'fetch failed', answer: null } : delivered));

    const results = await new OutboxService().deliver([booking, resolved]);

    expect(postEnvelope).toHaveBeenCalledTimes(2); // low_stock (failed) and the DHL booking; not low_stock_resolved
    expect(results).toEqual([
      expect.objectContaining({ id: 3, delivered: true }),
      expect.objectContaining({ id: 2, delivered: false, error: 'an earlier message to this partner is not delivered yet' }),
    ]);
  });

  it('claims a message before sending it: only when it is unsent and nobody else holds it', async () => {
    db.outboxMessage.findMany.mockResolvedValue([lowStock]);
    postEnvelope.mockResolvedValue(delivered);
    const before = Date.now();

    await new OutboxService().deliver([lowStock]);

    const claim = db.outboxMessage.updateMany.mock.calls[0][0];
    expect(claim.where).toEqual({ id: 1, sentAt: null, OR: [{ claimedUntil: null }, { claimedUntil: { lt: expect.any(Date) } }] });
    expect(claim.data.claimedUntil.getTime()).toBeGreaterThanOrEqual(before + CLAIM_MS);
    expect(db.outboxMessage.updateMany.mock.invocationCallOrder[0]).toBeLessThan(postEnvelope.mock.invocationCallOrder[0]);
  });

  // Never processed twice: the retry timer and a new request cannot send the same message at the same moment
  it('does not send a message that another sender holds', async () => {
    db.outboxMessage.findMany.mockResolvedValueOnce([lowStock]).mockResolvedValueOnce([]);
    db.outboxMessage.updateMany.mockResolvedValue({ count: 0 });

    const [result] = await new OutboxService().deliver([lowStock]);

    expect(postEnvelope).not.toHaveBeenCalled();
    expect(result.delivered).toBe(false);
  });

  it('reports a message as delivered when another sender delivered it meanwhile', async () => {
    db.outboxMessage.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 1 }]);

    const [result] = await new OutboxService().deliver([lowStock]);

    expect(postEnvelope).not.toHaveBeenCalled();
    expect(result).toMatchObject({ id: 1, delivered: true, error: null });
  });

  it('sets a purchase order to SENT_TO_SUPPLIER once Hong Kong has accepted it', async () => {
    db.outboxMessage.findMany.mockResolvedValue([purchaseOrder]);
    postEnvelope.mockResolvedValue({ error: null, answer: { po_number: 'PO-2026-000047', status: 'received' } });

    await new OutboxService().deliver([purchaseOrder]);

    expect(postEnvelope).toHaveBeenCalledWith('http://hongkong:3003/api/purchase-orders', purchaseOrder.payload);
    expect(db.replenishmentOrder.updateMany).toHaveBeenCalledWith({
      where: { poNumber: 'PO-2026-000047', status: 'PENDING' },
      data: { status: 'SENT_TO_SUPPLIER' },
    });
  });

  it('leaves the purchase order PENDING while Hong Kong cannot be reached', async () => {
    db.outboxMessage.findMany.mockResolvedValueOnce([purchaseOrder]).mockResolvedValueOnce([]);
    postEnvelope.mockResolvedValue({ error: 'fetch failed', answer: null });

    await new OutboxService().deliver([purchaseOrder]);

    expect(db.replenishmentOrder.updateMany).not.toHaveBeenCalled();
  });
});

describe('OutboxService.startRetrying', () => {
  it('sends waiting messages straight away and then every interval', async () => {
    vi.useFakeTimers();
    db.outboxMessage.findMany.mockResolvedValue([]);
    const outbox = new OutboxService();

    const stop = outbox.startRetrying(1000);
    await vi.advanceTimersByTimeAsync(2500);
    stop();

    expect(db.outboxMessage.findMany).toHaveBeenCalledTimes(3); // at the start, after 1 s and after 2 s
    expect(db.outboxMessage.findMany).toHaveBeenCalledWith({ where: { sentAt: null }, orderBy: { id: 'asc' } });
  });
});
