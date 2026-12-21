import { beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({ order: { findUnique: vi.fn() }, event: { findFirst: vi.fn(), findMany:vi.fn() } }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
import { OrderService } from '../src/services/OrderService.js';
beforeEach(() => vi.resetAllMocks());
describe('single order projection and last event', () => {
  it('uses exact order correlation and partner time for the latest event and ETA', async () => {
    const order = { orderNumber: 'ORD-2026-000123', status: 'delivered' };
    db.order.findUnique.mockResolvedValue(order);
    db.event.findFirst.mockResolvedValue({ messageType:'delivered',source:'dhl',sentAt:new Date('2026-12-04T10:00:00Z') });
    db.event.findMany.mockResolvedValue([{messageType:'in_transit',source:'dhl',sentAt:new Date('2026-12-04T09:00:00Z'),envelope:JSON.stringify({data:{order_number:order.orderNumber,eta:'2026-12-04T12:00:00Z'}})}]);
    const result = await new OrderService().getOrderStatus(order.orderNumber);
    expect(result).toEqual({ order, lastEvent: { message_type: 'delivered', source: 'dhl', sent_at: '2026-12-04T10:00:00.000Z' }, eta: '2026-12-04T12:00:00Z',deliveredAt:null,contact:null });
    expect(db.event.findFirst.mock.calls[0][0]).toEqual({ where: { orderNumbers: { contains: '"ORD-2026-000123"' } }, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }] });
  });
  it('returns null without querying events when the order is absent', async () => {
    db.order.findUnique.mockResolvedValue(null);
    expect(await new OrderService().getOrderStatus('ORD-2026-999999')).toBeNull();
    expect(db.event.findFirst).not.toHaveBeenCalled();
  });
});
