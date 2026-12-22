import { describe, it, expect } from 'vitest';
import { weeklyKpis } from '../src/lib/weeklyKpis.js';
const order = (id: string) => ({ orderNumber: id, status: 'delivered', promisedDeliveryDate: '2026-12-04' });
let id = 0;
const ev = (type: string, number: string, time: string, data: Record<string, unknown> = {}) => ({ messageId: String(++id), messageType: type, sentAt: new Date(time), envelope: JSON.stringify({ data: { order_number: number, ...data } }) });
describe('weekly management KPIs and evidence', () => {
    it('calculates the delivery fraction per completion week, without counting duplicate delivery events', () => {
        const events = [ev('order_created', 'A', '2026-11-30T10:00:00Z', { promised_delivery_date: '2026-12-04' }), ev('order_created', 'B', '2026-11-30T10:00:00Z', { promised_delivery_date: '2026-12-04' }), ev('delivered', 'A', '2026-12-04T10:00:00Z', { delivered_at: '2026-12-04T10:00:00Z' }), ev('delivered', 'A', '2026-12-04T11:00:00Z', { delivered_at: '2026-12-04T10:00:00Z' }), ev('delivered', 'B', '2026-12-05T10:00:00Z', { delivered_at: '2026-12-05T10:00:00Z' })];
        const report = weeklyKpis([order('A'), order('B')], events);
        expect(report.weeks[0]).toMatchObject({ week: '2026-11-30', delivered_orders: 2, on_time_delivery_rate: .5 });
        expect(report.weeks[0].evidence.on_time_delivery_rate.map(r => r.order_number)).toEqual(['A', 'B']);
        expect(report.weeks[0].cycle_time_hours).toBe(108);
    });
    it('computes print turnaround from warehouse handover to printed ready', () => { const events = [ev('sent_to_print', 'A', '2026-12-02T10:00:00Z'), ev('printed', 'A', '2026-12-02T14:00:00Z')]; expect(weeklyKpis([order('A')], events).weeks[0].print_turnaround_hours).toBe(4); });
    it('keeps empty delivery denominators and missing capacity inputs unavailable', () => { const events = [ev('rejected_demand', 'A', '2026-12-02T10:00:00Z', { lines: [{ sku: 'MUG' }] })]; const report = weeklyKpis([], events); expect(report.weeks[0].on_time_delivery_rate).toBeNull(); expect(report.weeks[0]).not.toHaveProperty('return_rate'); expect(report.weeks[0].evidence).not.toHaveProperty('return_rate'); expect(report.missing_inputs.join(' ')).not.toMatch(/return/i); expect(report.capacity).toEqual({ printing: null, dhl: null }); expect(report.weeks[0].evidence.stock_shortages[0]).toMatchObject({ reference: 'MUG', order_number: null }); });
    it('assigns Sunday to the preceding Monday and excludes unfinished orders from delivery rate', () => { const events = [ev('delivered', 'A', '2026-12-06T10:00:00Z', { delivered_at: '2026-12-06T10:00:00Z' })]; expect(weeklyKpis([order('A'), { ...order('B'), status: 'in_transit' }], events).weeks[0].week).toBe('2026-11-30'); });
});

it('counts only final customer delivery when earlier DHL legs were delivered on time',()=>{
 const report=weeklyKpis([order('A')],[
  ev('delivered','A','2026-12-03T10:00:00Z',{leg:'warehouse_to_printing',delivered_at:'2026-12-03T10:00:00Z'}),
  ev('delivered','A','2026-12-05T10:00:00Z',{leg:'print_to_customer',delivered_at:'2026-12-05T10:00:00Z'}),
 ]);
 expect(report.weeks[0].on_time_delivery_rate).toBe(0);
});
it('compares the delivery promise with the Amsterdam calendar date',()=>{
 const report=weeklyKpis([order('A')],[ev('delivered','A','2026-12-04T23:30:00Z',{delivered_at:'2026-12-04T23:30:00Z'})]);
 expect(report.weeks[0].on_time_delivery_rate).toBe(0);
});
