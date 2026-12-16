import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
const { getOrderStatus } = vi.hoisted(() => ({ getOrderStatus: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ orderService: { getOrderStatus }, eventService: {} }));
import { app } from '../src/app.js';
let server: Server;
let base: string;
const order = { orderNumber: 'ORD-2026-000123', customerType: 'B2B', status: 'in_transit', openExceptions: '["failed_delivery","print_breakdown"]', promisedDeliveryDate: '2026-12-04', lastUpdateAt: new Date('2026-12-03T10:00:00Z'), responsiblePartner: 'dhl' };
beforeAll(() => { server = app.listen(0); base = `http://localhost:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => getOrderStatus.mockReset());
describe('US-CT-19 GetOrderStatus', () => {
  it('returns current status, promise, latest partner event and every open exception', async () => {
    const lastEvent = { message_type: 'delivery_failed', source: 'dhl', sent_at: '2026-12-03T10:00:00.000Z' };
    getOrderStatus.mockResolvedValue({ order, lastEvent, eta: '2026-12-05T12:00:00Z' });
    const response = await fetch(`${base}/api/orders/${order.orderNumber}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ meta: { message_type: 'order_status', source: 'controltower' }, data: { order_number: order.orderNumber, status: 'in_transit', promised_delivery_date: '2026-12-04', open_exceptions: ['failed_delivery', 'print_breakdown'], last_event: lastEvent, eta: '2026-12-05T12:00:00Z' } });
    expect(getOrderStatus).toHaveBeenCalledWith(order.orderNumber);
  });
  it('shows seeded orders without fabricating an event or ETA', async () => {
    getOrderStatus.mockResolvedValue({ order: { ...order, openExceptions: '[]' }, lastEvent: null, eta: null });
    expect((await (await fetch(`${base}/api/orders/${order.orderNumber}`)).json()).data).toMatchObject({ last_event: null, eta: null, open_exceptions: [] });
  });
  it('returns 404 for an unknown order', async () => {
    getOrderStatus.mockResolvedValue(null);
    const response = await fetch(`${base}/api/orders/ORD-2026-999999`);
    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe('NOT_FOUND');
  });
  it('rejects malformed identifiers before querying storage', async () => {
    const response = await fetch(`${base}/api/orders/not-an-order`);
    expect(response.status).toBe(400);
    expect(getOrderStatus).not.toHaveBeenCalled();
  });
});
