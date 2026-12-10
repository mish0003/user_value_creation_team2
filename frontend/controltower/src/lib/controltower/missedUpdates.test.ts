import { describe, expect, it } from 'vitest';
import { buildMissedUpdateAlerts, hoursSinceUpdate, missedUpdateUrgency } from './missedUpdates';
import type { OrderOverview } from './orders';

// US-CT-08: missed status update alert
const NOW = new Date('2026-12-08T12:00:00Z');

function order(overrides: Partial<OrderOverview>): OrderOverview {
  return {
    order_number: 'ORD-2026-000123',
    customer_type: 'B2C',
    status: 'received_reserved',
    open_exceptions: [],
    promised_delivery_date: '2026-12-12',
    last_update_at: '2026-12-08T09:00:00Z',
    responsible_partner: 'warehouse',
    ...overrides,
  };
}

describe('buildMissedUpdateAlerts', () => {
  it('gives no alert while the partner is still within its time', () => {
    expect(buildMissedUpdateAlerts([order({ last_update_at: '2026-12-07T12:00:00Z' })], NOW)).toEqual([]);
  });

  it('alerts when the warehouse has not picked the blanks within 24 hours', () => {
    const [alert] = buildMissedUpdateAlerts([order({ last_update_at: '2026-12-07T11:00:00Z' })], NOW);
    expect(alert).toEqual({
      order_number: 'ORD-2026-000123',
      exception_type: 'missed_status_update',
      issue: 'No status update from Warehouse for 25 hours (status received reserved, expected within 24 hours)',
      urgency: 'Medium',
      responsible_party: 'Warehouse',
      next_action: 'Ask Warehouse for the status of ORD-2026-000123',
    });
  });

  it('names the partner responsible for the current step', () => {
    const orders = [
      order({ order_number: 'ORD-2026-000124', status: 'sent_to_print', responsible_partner: 'printing', last_update_at: '2026-12-06T12:00:00Z' }),
      order({ order_number: 'ORD-2026-000125', status: 'printed_ready', responsible_partner: 'dhl', last_update_at: '2026-12-06T12:00:00Z' }),
    ];
    expect(buildMissedUpdateAlerts(orders, NOW).map((alert) => [alert.order_number, alert.responsible_party])).toEqual([
      ['ORD-2026-000124', 'Printing'],
      ['ORD-2026-000125', 'DHL'],
    ]);
  });

  it('gives DHL 48 hours while the parcel is in transit', () => {
    const inTransit = (lastUpdate: string) => order({ status: 'in_transit', responsible_partner: 'dhl', last_update_at: lastUpdate });
    expect(buildMissedUpdateAlerts([inTransit('2026-12-06T13:00:00Z')], NOW)).toEqual([]);
    expect(buildMissedUpdateAlerts([inTransit('2026-12-06T11:00:00Z')], NOW)).toHaveLength(1);
  });

  it('alerts right after the limit, not only once a full extra hour has passed', () => {
    // exactly 24:00 is still in time, 24:01 and 24:30 are late
    expect(buildMissedUpdateAlerts([order({ last_update_at: '2026-12-07T12:00:00Z' })], NOW)).toEqual([]);
    expect(buildMissedUpdateAlerts([order({ last_update_at: '2026-12-07T11:59:00Z' })], NOW)).toHaveLength(1);
    const [alert] = buildMissedUpdateAlerts([order({ last_update_at: '2026-12-07T11:30:00Z' })], NOW);
    expect(alert.issue).toBe('No status update from Warehouse for 24 hours (status received reserved, expected within 24 hours)');

    // in transit: exactly 48:00 is still in time, 48:01 is late
    const inTransit = (lastUpdate: string) => order({ status: 'in_transit', responsible_partner: 'dhl', last_update_at: lastUpdate });
    expect(buildMissedUpdateAlerts([inTransit('2026-12-06T12:00:00Z')], NOW)).toEqual([]);
    expect(buildMissedUpdateAlerts([inTransit('2026-12-06T11:59:00Z')], NOW)).toHaveLength(1);
  });

  it('turns High right after twice the limit', () => {
    const urgency = (lastUpdate: string) => buildMissedUpdateAlerts([order({ last_update_at: lastUpdate })], NOW)[0].urgency;
    expect(urgency('2026-12-06T12:00:00Z')).toBe('Medium'); // exactly 48:00 on a 24-hour step
    expect(urgency('2026-12-06T11:30:00Z')).toBe('High'); // 48:30
  });

  it('gives no alert for a delivered order', () => {
    expect(buildMissedUpdateAlerts([order({ status: 'delivered', responsible_partner: null, last_update_at: '2026-12-01T12:00:00Z' })], NOW)).toEqual([]);
  });

  it('leaves out an order with an open exception, because its own alert already explains the wait', () => {
    const held = order({ open_exceptions: ['in_customs'], last_update_at: '2026-12-01T12:00:00Z' });
    expect(buildMissedUpdateAlerts([held], NOW)).toEqual([]);
  });

  it('ignores an order whose last update time cannot be read', () => {
    expect(buildMissedUpdateAlerts([order({ last_update_at: 'unknown' })], NOW)).toEqual([]);
  });
});

describe('missedUpdateUrgency', () => {
  it('is Medium once the update is missed and High when it is more than twice as late as allowed', () => {
    expect(missedUpdateUrgency(25, 24)).toBe('Medium');
    expect(missedUpdateUrgency(48, 24)).toBe('Medium');
    expect(missedUpdateUrgency(48.5, 24)).toBe('High');
    expect(missedUpdateUrgency(49, 24)).toBe('High');
  });
});

describe('hoursSinceUpdate', () => {
  it('counts exact hours since the last status update, not rounded down', () => {
    expect(hoursSinceUpdate(order({ last_update_at: '2026-12-08T09:30:00Z' }), NOW)).toBe(2.5);
  });
});
