import { describe, it, expect, vi, beforeEach } from 'vitest';
const mocks = vi.hoisted(() => ({ get: vi.fn(), receive: vi.fn() }));
vi.mock('../src/services/OrderService.js', () => ({ OrderService: class {
        getOrderStatus = mocks.get;
    } }));
vi.mock('../src/services/EventService.js', () => ({ EventService: class {
        receiveEvent = mocks.receive;
    } }));
import { DhlRefreshService } from '../src/services/DhlRefreshService.js';
const number = 'ORD-2026-000123';
const shipment = { shipment_id: 'SHP-000312', order_number: number, status: 'in_transit', eta: '2026-12-06T12:00:00Z', updated_at: '2026-12-04T10:00:00Z' };
beforeEach(() => { vi.clearAllMocks(); mocks.get.mockResolvedValue({ order: { orderNumber: number, status: 'in_transit' } }); });
describe('DHL pull verification', () => {
    it('records a validated partner snapshot and deduplicates the same snapshot identity', async () => {
        const request = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ data: { shipments: [shipment] } }), { status: 200 }));
        const service = new DhlRefreshService(request);
        await service.refresh(number);
        await service.refresh(number);
        expect(request.mock.calls[0][0]).toContain('/shipments?order_number=ORD-2026-000123');
        expect(mocks.receive.mock.calls[0][0]).toMatchObject({ meta: { message_type: 'in_transit', source: 'dhl', sent_at: shipment.updated_at }, data: { eta: shipment.eta } });
        expect(mocks.receive.mock.calls[0][0].meta.message_id).toBe(mocks.receive.mock.calls[1][0].meta.message_id);
    });
    it('leaves stored state unchanged on timeout', async () => { await expect(new DhlRefreshService(vi.fn().mockRejectedValue(new Error('timeout'))).refresh(number)).rejects.toMatchObject({ status: 502 }); expect(mocks.receive).not.toHaveBeenCalled(); });
    it('does not guess aggregate status when there are multiple shipments', async () => { const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { shipments: [shipment, { ...shipment, shipment_id: 'SHP-000313' }] } }))); await expect(new DhlRefreshService(request).refresh(number)).rejects.toMatchObject({ status: 409 }); expect(mocks.receive).not.toHaveBeenCalled(); });
    it('does not fabricate missing delivered_at evidence', async () => { const request = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ data: { shipments: [{ ...shipment, status: 'delivered' }] } }))).mockResolvedValueOnce(new Response(JSON.stringify({ data: { shipment: {} } }))); await expect(new DhlRefreshService(request).refresh(number)).rejects.toMatchObject({ status: 502 }); expect(mocks.receive).not.toHaveBeenCalled(); });
});
