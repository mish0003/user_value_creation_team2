import { describe, expect, it } from 'vitest';
import { customsHoldsForOrder, describeCustomsHold, openCustomsHolds } from './customsHolds';
import { buildOrderAlerts } from './orderAlerts';
import { formatEventDetails, type ControlTowerEvent } from './alerts';
import { buildStockAlerts } from './stockAlerts';
import type { OrderOverview } from './orders';

// US-CT-05: details of a Hong Kong shipment held in customs on the dashboard
function event(message_type: string, sent_at: string, data: Record<string, unknown>, source = 'hongkong'): ControlTowerEvent {
  return { meta: { message_type, source, sent_at }, data };
}

const lines = (sku: string) => [{ line_number: 1, sku, quantity: 300 }];
const hold = (asn: string, sku: string, sentAt: string, location = 'Port of Rotterdam', release = '2026-12-12') =>
  event('customs_hold', sentAt, { po_number: `PO-2026-${asn.slice(-6)}`, asn_number: asn, lines: lines(sku), customs_location: location, expected_release_date: release, held_at: sentAt });
const release = (asn: string, sku: string, sentAt: string) =>
  event('customs_released', sentAt, { po_number: `PO-2026-${asn.slice(-6)}`, asn_number: asn, lines: lines(sku), released_at: sentAt });
const orderCreated = (orderNumber: string, sku: string) =>
  event('order_created', '2026-12-01T08:00:00Z', { order_number: orderNumber, lines: [{ line_number: 1, sku, quantity: 2 }] }, 'webshop');

const order: OrderOverview = {
  order_number: 'ORD-2026-000123', customer_type: 'B2C', status: 'received_reserved', open_exceptions: ['in_customs'],
  promised_delivery_date: '2026-12-10', last_update_at: '2026-12-01T10:00:00Z', responsible_partner: 'warehouse',
};

describe('openCustomsHolds', () => {
  it('lists a held shipment until its release comes in', () => {
    expect(openCustomsHolds([hold('ASN-000044', 'SKU02LW', '2026-12-01T10:00:00Z')])).toEqual([
      { asn_number: 'ASN-000044', po_number: 'PO-2026-000044', customs_location: 'Port of Rotterdam', expected_release_date: '2026-12-12', skus: ['SKU02LW'] },
    ]);
    expect(openCustomsHolds([
      release('ASN-000044', 'SKU02LW', '2026-12-02T10:00:00Z'),
      hold('ASN-000044', 'SKU02LW', '2026-12-01T10:00:00Z'),
    ])).toEqual([]);
  });

  it('lists the shipment again when it is held after a release, earliest release first', () => {
    const holds = openCustomsHolds([
      hold('ASN-000044', 'SKU02LW', '2026-12-01T10:00:00Z'),
      release('ASN-000044', 'SKU02LW', '2026-12-02T10:00:00Z'),
      hold('ASN-000044', 'SKU02LW', '2026-12-03T10:00:00Z', 'Port of Rotterdam', '2026-12-20'),
      hold('ASN-000046', 'SKU03MP', '2026-12-03T11:00:00Z', 'Schiphol', '2026-12-15'),
    ]);
    expect(holds.map((item) => [item.asn_number, item.expected_release_date])).toEqual([['ASN-000046', '2026-12-15'], ['ASN-000044', '2026-12-20']]);
  });
});

describe('customsHoldsForOrder', () => {
  const events = [orderCreated('ORD-2026-000123', 'SKU02LW'), hold('ASN-000044', 'SKU02LW', '2026-12-01T10:00:00Z'), hold('ASN-000046', 'SKU03MP', '2026-12-01T11:00:00Z')];

  it('finds only the holds with a SKU the order needs', () => {
    expect(customsHoldsForOrder(events, 'ORD-2026-000123').map((item) => item.asn_number)).toEqual(['ASN-000044']);
  });

  it('finds nothing for an order the control tower has no lines for', () => {
    expect(customsHoldsForOrder(events, 'ORD-2026-999999')).toEqual([]);
  });
});

describe('the In customs alert (US-CT-05)', () => {
  it('says where the shipment is held and when it should be released', () => {
    const events = [orderCreated('ORD-2026-000123', 'SKU02LW'), hold('ASN-000044', 'SKU02LW', '2026-12-01T10:00:00Z')];
    const [alert] = buildOrderAlerts([order], events, new Date('2026-12-02T10:00:00Z'));
    expect(alert).toMatchObject({
      exception_type: 'in_customs',
      issue: 'Shipment held in customs: ASN-000044 (PO-2026-000044) at Port of Rotterdam, expected release 2026-12-12',
      responsible_party: 'Hong Kong supplier',
    });
  });

  it('keeps the general text when the hold is not in the loaded events', () => {
    const [alert] = buildOrderAlerts([order], [], new Date('2026-12-02T10:00:00Z'));
    expect(alert.issue).toBe('Shipment held in customs');
  });
});

describe('customs events in the activity log', () => {
  it('shows the shipment, the location and the expected release', () => {
    expect(formatEventDetails(hold('ASN-000044', 'SKU02LW', '2026-12-01T10:00:00Z'))).toBe('ASN-000044 held at Port of Rotterdam, expected release 2026-12-12');
    expect(formatEventDetails(release('ASN-000044', 'SKU02LW', '2026-12-02T10:00:00Z'))).toBe('ASN-000044 released');
  });
});

describe('low-stock alert while the replenishment is in customs', () => {
  const lowStock = event('low_stock', '2026-12-01T09:00:00Z', { sku: 'SKU02LW', available_quantity: 5, reorder_point: 20 }, 'warehouse');
  const dispatched = event('po_dispatched', '2026-12-01T09:30:00Z', { po_number: 'PO-2026-000044', lines: lines('SKU02LW'), dispatched_at: '2026-12-01T09:30:00Z', eta: '2026-12-16T00:00:00Z' });

  it('asks to follow up with the supplier instead of waiting for the ETA', () => {
    const [alert] = buildStockAlerts([lowStock, dispatched, hold('ASN-000044', 'SKU02LW', '2026-12-01T10:00:00Z')]);
    expect(alert.next_action).toBe(`Follow up with the Hong Kong supplier: ${describeCustomsHold(openCustomsHolds([hold('ASN-000044', 'SKU02LW', '2026-12-01T10:00:00Z')])[0])}`);
  });

  it('goes back to waiting for the goods receipt after the release', () => {
    const [alert] = buildStockAlerts([lowStock, dispatched, hold('ASN-000044', 'SKU02LW', '2026-12-01T10:00:00Z'), release('ASN-000044', 'SKU02LW', '2026-12-02T10:00:00Z')]);
    expect(alert.next_action).toBe('Register the goods receipt of PO-2026-000044 when it arrives (ETA 2026-12-16)');
  });
});
