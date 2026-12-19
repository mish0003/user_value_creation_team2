import { describe, expect, it } from 'vitest';
import { buildOrderAlerts, deliveryUrgency } from './orderAlerts';
import type { OrderOverview } from './orders';
const order: OrderOverview = { order_number: 'ORD-2026-000123', customer_type: 'B2C', status: 'in_transit', open_exceptions: ['failed_delivery'], promised_delivery_date: '2026-12-04', last_update_at: '2026-12-03T10:00:00Z', responsible_partner: 'dhl' };
describe('stakeholder delivery urgency', () => {
  it.each([['2026-12-03', 'Low'], ['2026-12-04', 'Low'], ['2026-12-05', 'Medium'], ['2026-12-06', 'Medium'], ['2026-12-07', 'High']])('classifies delivery on %s as %s', (date, expected) => expect(deliveryUrgency('2026-12-04', date)).toBe(expected));
  it('uses calendar days across month and year boundaries', () => expect(deliveryUrgency('2026-12-31', '2027-01-03')).toBe('High'));
  it('does not invent urgency for invalid dates', () => expect(deliveryUrgency('2026-02-30', '2026-03-01')).toBe('Urgency not set'));
});
describe('US-CT-09 alert information', () => {
  const types = ['out_of_stock', 'in_customs', 'print_breakdown', 'carrier_capacity_shortage', 'shipment_unknown', 'failed_delivery', 'missed_status_update', 'late_delivery', 'new_partner_problem'];
  it.each(types)('fills all four fields and the affected order for %s', (type) => {
    const [alert] = buildOrderAlerts([{ ...order, open_exceptions: [type] }], [], new Date('2026-12-06T10:00:00Z'));
    expect(alert.order_number).toBe(order.order_number);
    for (const field of ['issue', 'urgency', 'responsible_party', 'next_action'] as const) expect(alert[field].trim().length).toBeGreaterThan(0);
    const expectedUrgency = type === 'carrier_capacity_shortage' || type === 'shipment_unknown' ? 'High' : 'Medium';
    expect(alert.urgency).toBe(expectedUrgency);
  });
  it('marks capacity shortage, unknown package, and incorrect address as High urgency even when on time', () => {
    const onTime = new Date('2026-12-01T10:00:00Z');
    expect(buildOrderAlerts([{ ...order, open_exceptions: ['carrier_capacity_shortage'] }], [], onTime)[0].urgency).toBe('High');
    expect(buildOrderAlerts([{ ...order, open_exceptions: ['shipment_unknown'] }], [], onTime)[0].urgency).toBe('High');

    const wrongAddress = { meta: { message_type: 'delivery_failed', source: 'dhl', sent_at: '2026-12-01T09:00:00Z' }, data: { order_number: order.order_number, reason: 'incorrect_address' } };
    expect(buildOrderAlerts([{ ...order, open_exceptions: ['failed_delivery'] }], [wrongAddress], onTime)[0].urgency).toBe('High');

    const notHome = { meta: { message_type: 'delivery_failed', source: 'dhl', sent_at: '2026-12-01T09:00:00Z' }, data: { order_number: order.order_number, reason: 'customer_not_home' } };
    expect(buildOrderAlerts([{ ...order, open_exceptions: ['failed_delivery'] }], [notHome], onTime)[0].urgency).toBe('Low');
  });
  it('suggests contacting the supplier for customs and printing for a breakdown', () => {
    const alerts = buildOrderAlerts([{ ...order, open_exceptions: ['in_customs', 'print_breakdown'] }], []);
    expect(alerts[0].responsible_party).toBe('Hong Kong supplier');
    expect(alerts[0].next_action).toContain('Contact supplier');
    expect(alerts[1].responsible_party).toBe('Printing');
  });
  it('uses the latest ETA without hiding an already overdue undelivered order', () => {
    const event = { meta: { message_type: 'in_transit', source: 'dhl', sent_at: '2026-12-01T10:00:00Z' }, data: { order_number: order.order_number, eta: '2026-12-07T10:00:00Z' } };
    expect(buildOrderAlerts([order], [event], new Date('2026-12-01'))[0].urgency).toBe('High');
    expect(buildOrderAlerts([order], [event], new Date('2026-12-09'))[0].urgency).toBe('High');
  });
  it('does not reuse an unrelated order ETA', () => {
    const event = { meta: { message_type: 'in_transit', source: 'dhl', sent_at: '2026-12-01T10:00:00Z' }, data: { order_number: 'ORD-2026-999999', eta: '2026-12-09T10:00:00Z' } };
    expect(buildOrderAlerts([order], [event], new Date('2026-12-01'))[0].urgency).toBe('Low');
  });
  it('removes an alert once its exception is closed', () => expect(buildOrderAlerts([{ ...order, open_exceptions: [] }], [])).toEqual([]));
});
describe('US-CT-11 print breakdown shows the expected repair time', () => {
  const breakdown = (sentAt: string, repairAt: string, orders = [order.order_number]) => ({
    meta: { message_type: 'print_breakdown', source: 'printing', sent_at: sentAt },
    data: { affected_order_numbers: orders, expected_repair_at: repairAt }
  });
  const brokenOrder = { ...order, open_exceptions: ['print_breakdown'] };
  it('shows the repair time in Dutch time', () => {
    const [alert] = buildOrderAlerts([brokenOrder], [breakdown('2026-12-04T08:00:00Z', '2026-12-04T13:00:00Z')]);
    expect(alert.issue).toBe('Printing machine breakdown – expected repair: 4 Dec 2026, 14:00');
  });
  it('uses the newest breakdown when there were several', () => {
    const events = [breakdown('2026-12-04T08:00:00Z', '2026-12-04T13:00:00Z'), breakdown('2026-12-04T09:00:00Z', '2026-12-04T15:00:00Z')];
    expect(buildOrderAlerts([brokenOrder], events)[0].issue).toContain('16:00');
  });
  it('keeps the old text when no breakdown event for this order is known', () => {
    const otherOrder = breakdown('2026-12-04T08:00:00Z', '2026-12-04T13:00:00Z', ['ORD-2026-999999']);
    expect(buildOrderAlerts([brokenOrder], [otherOrder])[0].issue).toBe('Printing machine breakdown');
  });
});

// Sprint 3 explicitly removes return handling, including legacy stored exceptions.
it('does not turn a legacy return into an alert but retains unrelated exceptions',()=>{
 const result=buildOrderAlerts([{...order,open_exceptions:['return','new_partner_problem']}],[]);
 expect(result.map(item=>item.exception_type)).toEqual(['new_partner_problem']);
});
