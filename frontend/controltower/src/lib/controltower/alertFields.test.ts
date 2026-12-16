import { describe, expect, it } from 'vitest';
import type { ControlTowerEvent } from './alerts';
import { buildCustomsAlerts } from './customsHolds';
import { buildTimingAlerts } from './deliveryTiming';
import { buildOrderAlerts } from './orderAlerts';
import type { OrderOverview } from './orders';
import { buildStockAlerts } from './stockAlerts';

// US-CT-09: every alert shows the issue, urgency, responsible party and a suggested next action,
// and the suggested action matches the exception type (e.g. "Contact supplier" for a customs hold).

const NOW = new Date('2026-12-10T12:00:00Z');

function event(message_type: string, source: string, sent_at: string, data: Record<string, unknown>): ControlTowerEvent {
  return { meta: { message_type, source, sent_at }, data };
}

function order(overrides: Partial<OrderOverview>): OrderOverview {
  return {
    order_number: 'ORD-2026-000123',
    customer_type: 'B2C',
    status: 'sent_to_print',
    open_exceptions: [],
    promised_delivery_date: '2026-12-08',
    last_update_at: '2026-12-08T09:00:00Z',
    responsible_partner: 'printing',
    ...overrides,
  };
}

type Alert = { issue: string; urgency: string; responsible_party: string; next_action: string };

function expectAllFourFields(alert: Alert) {
  expect(alert.issue.trim()).not.toBe('');
  expect(['Low', 'Medium', 'High']).toContain(alert.urgency);
  expect(alert.responsible_party.trim()).not.toBe('');
  expect(alert.next_action.trim()).not.toBe('');
}

// Every exception type an order can have, with the words its suggested action must contain
const ORDER_EXCEPTIONS: [type: string, action: RegExp][] = [
  ['out_of_stock', /warehouse/i],
  ['in_customs', /contact supplier/i],
  ['print_breakdown', /printing/i],
  ['shipment_unknown', /DHL/],
  ['carrier_capacity_shortage', /DHL/],
  ['failed_delivery', /DHL/],
  ['return', /return/i],
  ['missed_status_update', /status update/i],
  ['late_delivery', /delivery plan/i],
];

describe('order alerts (US-CT-09)', () => {
  it.each(ORDER_EXCEPTIONS)('%s has all four fields and a matching action', (type, action) => {
    const [alert] = buildOrderAlerts([order({ open_exceptions: [type] })], [], NOW);
    expectAllFourFields(alert);
    expect(alert.next_action).toMatch(action);
  });

  it('an exception type the dashboard does not know yet still gets all four fields', () => {
    const [alert] = buildOrderAlerts([order({ open_exceptions: ['wrong_colour'] })], [], NOW);
    expectAllFourFields(alert);
    expect(alert).toMatchObject({ issue: 'wrong colour', responsible_party: 'printing' });
  });
});

describe('other alert types (US-CT-09)', () => {
  it('a low-stock alert names the warehouse and the reorder', () => {
    const [alert] = buildStockAlerts([
      event('low_stock', 'warehouse', '2026-12-09T10:00:00Z', { sku: 'SKU03MP', available_quantity: 0, reorder_point: 15, reorder_quantity: 50 }),
    ]);
    expectAllFourFields(alert);
    expect(alert.responsible_party).toBe('Warehouse');
    expect(alert.next_action).toMatch(/reorder/i);
  });

  it('a customs hold alert tells the operator to contact the supplier', () => {
    const [alert] = buildCustomsAlerts([
      event('customs_hold', 'hongkong', '2026-12-09T10:00:00Z', {
        po_number: 'PO-2026-000044', asn_number: 'ASN-000044', lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 300 }],
        customs_location: 'Port of Rotterdam', expected_release_date: '2026-12-12', held_at: '2026-12-09T10:00:00Z',
      }),
    ], NOW);
    expectAllFourFields(alert);
    expect(alert.responsible_party).toBe('Hong Kong supplier');
    expect(alert.next_action).toMatch(/contact the hong kong supplier/i);
  });

  it('a late delivery alert asks the responsible partner for the delivery plan', () => {
    const created = event('order_created', 'webshop', '2026-11-20T09:00:00Z', { order_number: 'ORD-2026-000123' });
    const [alert] = buildTimingAlerts([order({ promised_delivery_date: '2026-11-27' })], [created], NOW);
    expectAllFourFields(alert);
    expect(alert.next_action).toMatch(/delivery plan/i);
  });
});
