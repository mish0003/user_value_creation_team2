import { beforeEach, describe, expect, it, vi } from 'vitest';
const { findMany, events } = vi.hoisted(() => ({ findMany: vi.fn(), events: vi.fn().mockResolvedValue([]) }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: { order: { findMany }, event: {findMany:events} } }));
import { OrderService } from '../src/services/OrderService.js';

beforeEach(() => { findMany.mockReset(); });

describe('OrderService', () => {
  it('lists open orders from every partner, excluding delivered orders, with stable newest-first ordering', async () => {
    const rows = [{ orderNumber: 'ORD-2026-000123' }];
    findMany.mockResolvedValue(rows);
    expect(await new OrderService().getOrders()).toEqual(rows.map(row=>({...row,eta:null,deliveredAt:null})));
    expect(findMany).toHaveBeenCalledWith({
      where: { status: { not: 'delivered' } },
      orderBy: [{ lastUpdateAt: 'desc' }, { orderNumber: 'asc' }],
    });
  });

  it('propagates storage failures to the route error handler', async () => {
    findMany.mockRejectedValue(new Error('Storage unavailable'));
    await expect(new OrderService().getOrders()).rejects.toThrow('Storage unavailable');
  });
});
