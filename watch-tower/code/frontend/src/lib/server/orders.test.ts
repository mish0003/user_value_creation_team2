import { describe, expect, it, vi } from 'vitest';
import { loadOrders } from './orders';

const order = {
  order_number: 'ORD-2026-000123', customer_type: 'B2C', status: 'received_reserved',
  open_exceptions: [], promised_delivery_date: '2026-11-30',
  last_update_at: '2026-11-27T14:05:00Z', responsible_partner: 'warehouse'
};

describe('Order overview loader', () => {
  it('loads contract data from the configured API URL', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: { orders: [order] } }));
    expect(await loadOrders(fetcher, 'http://controltower:3006/api/'))
      .toEqual({ orders: [order], unavailable: false });
    expect(fetcher.mock.calls[0]?.[0]).toBe('http://controltower:3006/api/orders');
  });

  it('distinguishes an empty database from an unavailable API', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: { orders: [] } }));
    expect(await loadOrders(fetcher, 'http://localhost:3006/api'))
      .toEqual({ orders: [], unavailable: false });
  });

  it.each([
    new Response('offline', { status: 503 }),
    Response.json({ data: { orders: [{}] } }),
    Response.json({ error: { code: 'INTERNAL_ERROR' } }),
    new Response('not json')
  ])('handles unavailable or malformed upstream data without crashing the page', async (response) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
    expect(await loadOrders(fetcher, 'http://localhost:3006/api'))
      .toEqual({ orders: [], unavailable: true });
  });

  it('handles a refused connection or timeout', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('connection refused'));
    expect(await loadOrders(fetcher, 'http://localhost:3006/api'))
      .toEqual({ orders: [], unavailable: true });
  });
});
