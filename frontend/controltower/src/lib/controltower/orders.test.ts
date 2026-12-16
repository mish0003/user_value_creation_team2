import { describe, expect, it, vi } from 'vitest';
import { loadOrders, loadOrderHistory } from './orders';

const order = {
  order_number: 'ORD-2026-000123', customer_type: 'B2C', status: 'received_reserved',
  open_exceptions: [], promised_delivery_date: '2026-11-30',
  last_update_at: '2026-11-27T14:05:00Z', responsible_partner: 'warehouse',
};

describe('Control Tower order loader', () => {
  it('requests the Control Tower through the shared gateway helper', async () => {
    const requester = vi.fn().mockResolvedValue({ data: { orders: [order] } });
    expect(await loadOrders(requester)).toEqual({ orders: [order], unavailable: false });
    expect(requester.mock.calls[0]?.[0]).toBe('/controltower/api/orders');
    expect(requester.mock.calls[0]?.[1].signal).toBeInstanceOf(AbortSignal);
  });

  it('recognises an empty order overview', async () => {
    const requester = vi.fn().mockResolvedValue({ data: { orders: [] } });
    expect(await loadOrders(requester)).toEqual({ orders: [], unavailable: false });
  });

  it.each([null, { data: { orders: [{}] } }, { error: { code: 'INTERNAL_ERROR' } }])(
    'shows unavailable for an invalid response', async (payload) => {
      const requester = vi.fn().mockResolvedValue(payload);
      expect(await loadOrders(requester)).toEqual({ orders: [], unavailable: true });
    },
  );

  it('handles gateway failures and timeouts', async () => {
    const requester = vi.fn().mockRejectedValue(new Error('502 Bad Gateway'));
    expect(await loadOrders(requester)).toEqual({ orders: [], unavailable: true });
  });
});

describe('Completed order loader',()=>{
 it('requests bounded history and preserves pagination metadata',async()=>{
  const request=vi.fn().mockResolvedValue({data:{orders:[{...order,status:'delivered'}],has_more:true}});
  expect((await loadOrderHistory(' 000123 ',50,request)).hasMore).toBe(true);
  expect(request.mock.calls[0][0]).toBe('/controltower/api/orders/history?query=000123&offset=50&limit=50');
 });
 it('does not present malformed history as an empty result',async()=>{
  await expect(loadOrderHistory('',0,vi.fn().mockResolvedValue({data:{orders:[]}}))).rejects.toThrow();
 });
});
