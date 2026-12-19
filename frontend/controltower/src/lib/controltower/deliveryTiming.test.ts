import { describe, it, expect } from 'vitest';
import { deliveryTiming, workingDaysBetween, buildTimingAlerts } from './deliveryTiming';
import type { OrderOverview } from './orders';
const order: OrderOverview = { order_number: 'ORD-2026-000001', customer_type: 'B2C', status: 'in_transit', open_exceptions: [], promised_delivery_date: '2026-12-07', last_update_at: '2026-11-30T09:00:00Z', responsible_partner: 'dhl' };
const events = [{ meta: { message_type: 'order_created', source: 'webshop', sent_at: '2026-11-30T09:00:00Z' }, data: { order_number: order.order_number } }];
describe('delivery timing', () => {
    it('matches the webshop five-working-day calendar across a weekend', () => expect(workingDaysBetween('2026-11-30', '2026-12-07')).toBe(5));
    it('does not alert at exactly 120%, but does at day seven', () => { expect(deliveryTiming(order, events, new Date('2026-12-08')).lateAlert).toBe(false); expect(deliveryTiming(order, events, new Date('2026-12-09')).lateAlert).toBe(true); });
    it('uses forecast ETA to alert before the promise expires', () => { const eta = { meta: { message_type: 'in_transit', source: 'dhl', sent_at: '2026-12-01T10:00:00Z' }, data: { order_number: order.order_number, eta: '2026-12-09T12:00:00Z' } }; expect(buildTimingAlerts([order], [...events, eta], new Date('2026-12-01'))).toHaveLength(1); });
    it('marks a passed promise overdue independently of the 20% alert', () => expect(deliveryTiming(order, events, new Date('2026-12-08')).health).toBe('Overdue'));
    it('marks a future promise with an open exception at risk', () => expect(deliveryTiming({ ...order, open_exceptions: ['print_breakdown'] }, events, new Date('2026-12-01')).health).toBe('At risk'));
    it('does not invent lead time without an order-created event', () => expect(buildTimingAlerts([order], [], new Date('2026-12-20'))).toEqual([]));
    it('does not create new late alerts for completed orders', () => expect(buildTimingAlerts([{ ...order, status: 'delivered' }], events, new Date('2026-12-20'))).toEqual([]));
});

describe('S3-29 delivery outcomes',()=>{
 const completed={...order,status:'delivered',delivered_at:'2026-12-08T10:00:00Z'};
 it('separates projected delay from delivered late',()=>{
  expect(deliveryTiming({...order,eta:'2026-12-08T10:00:00Z'},[],new Date('2026-12-01')).outcome).toBe('Projected delay');
  expect(deliveryTiming(completed,[],new Date('2026-12-20')).outcome).toBe('Delivered late');
 });
 it('does not change an on-time delivery as the current date advances',()=>{
  expect(deliveryTiming({...completed,delivered_at:'2026-12-07T10:00:00Z'},[],new Date('2027-01-10')).outcome).toBe('Delivered on time');
 });
 it('does not treat last update as proof of delivery',()=>{
  expect(deliveryTiming({...completed,delivered_at:null},[]).outcome).toBe('Delivery time not supplied');
 });
 it('uses Amsterdam calendar days across midnight',()=>{
  expect(deliveryTiming({...completed,delivered_at:'2026-12-07T23:30:00Z'},[]).outcome).toBe('Delivered late');
 });
 it('ignores a delivery from the warehouse-to-printing leg',()=>{
  const upstream={meta:{message_type:'delivered',source:'dhl',sent_at:'2026-12-08T10:00:00Z'},data:{order_number:order.order_number,leg:'warehouse_to_printing',delivered_at:'2026-12-08T10:00:00Z'}};
  expect(deliveryTiming({...completed,delivered_at:null},[upstream]).outcome).toBe('Delivery time not supplied');
 });
});
