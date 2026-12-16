import { describe, expect, it, vi } from 'vitest';
import { loadOrderDetail } from './orderDetail';
const order = { order_number: 'ORD-2026-000123', status: 'in_transit', promised_delivery_date: '2026-12-04', open_exceptions: ['failed_delivery', 'print_breakdown'], last_event: { message_type: 'delivery_failed', source: 'dhl', sent_at: '2026-12-04T10:00:00Z' }, eta: null };
describe('single order loader', () => {
  it('uses the gateway detail endpoint and retains all exceptions', async () => {
    const request = vi.fn().mockResolvedValue({ data: order });
    expect((await loadOrderDetail(order.order_number, request)).order).toEqual(order);
    expect(request.mock.calls[0][0]).toBe('/controltower/api/orders/ORD-2026-000123');
  });
  it('distinguishes not found from an unavailable service', async () => {
    expect((await loadOrderDetail(order.order_number, vi.fn().mockRejectedValue(new Error('404 Not Found')))).notFound).toBe(true);
    expect((await loadOrderDetail(order.order_number, vi.fn().mockRejectedValue(new Error('502 Bad Gateway')))).notFound).toBe(false);
  });
  it('rejects a response for another order', async () => {
    expect((await loadOrderDetail('ORD-2026-999999', vi.fn().mockResolvedValue({ data: order }))).unavailable).toBe(true);
  });
});
