import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseEvent } from '../src/lib/eventSchemas.js';
import { example } from './helpers/events.js';

// A fake Prisma client; $transaction runs the callback with the same fake
const db = vi.hoisted(() => ({
  event: { findUnique: vi.fn(), create: vi.fn(), findMany: vi.fn() },
  order: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
import { EventService } from '../src/services/EventService.js';

const service = new EventService();

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
  db.event.findUnique.mockResolvedValue(null);
  db.event.create.mockResolvedValue({ id: 1 });
  db.order.findUnique.mockResolvedValue(null);
});

describe('EventService.receiveEvent', () => {
  it('stores the event with its envelope and creates the order for order_created', async () => {
    const event = parseEvent(example('order_created'));

    expect(await service.receiveEvent(event)).toEqual({ eventId: 1, duplicate: false });

    const stored = db.event.create.mock.calls[0][0].data;
    expect(stored).toMatchObject({
      messageId: event.meta.message_id, messageType: 'order_created', source: 'webshop',
      orderNumbers: '["ORD-2026-000123"]', sentAt: new Date('2026-11-28T10:00:00Z'),
    });
    expect(JSON.parse(stored.envelope)).toEqual({ meta: event.meta, data: event.data });
    expect(db.order.create).toHaveBeenCalledWith({ data: expect.objectContaining({ orderNumber: 'ORD-2026-000123', status: 'received_reserved' }) });
  });

  it('updates an existing order', async () => {
    db.order.findUnique.mockResolvedValue({
      orderNumber: 'ORD-2026-000123', customerType: 'B2C', status: 'received_reserved', openExceptions: '[]',
      promisedDeliveryDate: '2026-12-04', lastUpdateAt: new Date('2026-11-28T09:00:00Z'), responsiblePartner: 'warehouse',
    });
    await service.receiveEvent(parseEvent(example('sent_to_print')));
    expect(db.order.update).toHaveBeenCalledWith({
      where: { orderNumber: 'ORD-2026-000123' },
      data: expect.objectContaining({ status: 'sent_to_print', responsiblePartner: 'printing' }),
    });
  });

  it('stores an event for an unknown order without creating it', async () => {
    await service.receiveEvent(parseEvent(example('delivered')));
    expect(db.event.create).toHaveBeenCalled();
    expect(db.order.create).not.toHaveBeenCalled();
    expect(db.order.update).not.toHaveBeenCalled();
  });

  it('updates every affected order of a print breakdown', async () => {
    db.order.findUnique.mockImplementation(({ where }: { where: { orderNumber: string } }) => Promise.resolve({
      orderNumber: where.orderNumber, customerType: 'B2C', status: 'sent_to_print', openExceptions: '[]',
      promisedDeliveryDate: '2026-12-04', lastUpdateAt: new Date('2026-11-28T09:00:00Z'), responsiblePartner: 'printing',
    }));
    await service.receiveEvent(parseEvent(example('print_breakdown')));
    expect(db.order.update).toHaveBeenCalledTimes(2);
    expect(db.order.update.mock.calls.map((call) => call[0].data.openExceptions)).toEqual(['["print_breakdown"]', '["print_breakdown"]']);
  });

  it('ignores a message_id that was already processed', async () => {
    db.event.findUnique.mockResolvedValue({ id: 9 });
    expect(await service.receiveEvent(parseEvent(example('sent_to_print')))).toEqual({ eventId: 9, duplicate: true });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('treats a unique-constraint race on message_id as a duplicate', async () => {
    db.event.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 9 });
    db.$transaction.mockRejectedValue(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));
    expect(await service.receiveEvent(parseEvent(example('sent_to_print')))).toEqual({ eventId: 9, duplicate: true });
  });

  it('passes other storage errors on', async () => {
    db.$transaction.mockRejectedValue(new Error('disk full'));
    await expect(service.receiveEvent(parseEvent(example('sent_to_print')))).rejects.toThrow('disk full');
  });
});

describe('EventService.getEvents', () => {
  it('returns the feed newest first without filters', async () => {
    db.event.findMany.mockResolvedValue([]);
    await service.getEvents();
    expect(db.event.findMany).toHaveBeenCalledWith({ where: {}, orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }] });
  });

  it('filters on source and an exact order number', async () => {
    db.event.findMany.mockResolvedValue([]);
    await service.getEvents({ source: 'dhl', orderNumber: 'ORD-2026-000123' });
    expect(db.event.findMany).toHaveBeenCalledWith({
      where: { source: 'dhl', orderNumbers: { contains: '"ORD-2026-000123"' } },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    });
  });
});
