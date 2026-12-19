import { describe, expect, it } from 'vitest';
import { buildCustomsAlerts, describeCustomsHold, openCustomsHolds } from './customsHolds';
import { formatEventDetails, type ControlTowerEvent } from './alerts';
import { buildStockAlerts } from './stockAlerts';

// US-CT-05: details of a Hong Kong shipment held in customs on the dashboard
function event(message_type: string, sent_at: string, data: Record<string, unknown>, source = 'hongkong'): ControlTowerEvent {
  return { meta: { message_type, source, sent_at }, data };
}

const lines = (sku: string) => [{ line_number: 1, sku, quantity: 300 }];
const hold = (asn: string, sku: string, sentAt: string, location = 'Port of Rotterdam', release = '2026-12-12') =>
  event('customs_hold', sentAt, { po_number: `PO-2026-${asn.slice(-6)}`, asn_number: asn, lines: lines(sku), customs_location: location, expected_release_date: release, held_at: sentAt });
const release = (asn: string, sku: string, sentAt: string) =>
  event('customs_released', sentAt, { po_number: `PO-2026-${asn.slice(-6)}`, asn_number: asn, lines: lines(sku), released_at: sentAt });
describe('openCustomsHolds', () => {
  it('lists a held shipment until its release comes in', () => {
    expect(openCustomsHolds([hold('ASN-000044', 'SKU02LW', '2026-12-01T10:00:00Z')])).toEqual([
      { asn_number: 'ASN-000044', po_number: 'PO-2026-000044', customs_location: 'Port of Rotterdam', expected_release_date: '2026-12-12', skus: ['SKU02LW'], contents: ['SKU02LW × 300'] },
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

describe('the customs alert per held shipment (US-CT-05, review of #253)', () => {
  const now = new Date('2026-12-08T10:00:00Z');

  it('names the shipment, the location, the expected release and what is on it', () => {
    expect(buildCustomsAlerts([hold('ASN-000044', 'SKU02LW', '2026-12-07T10:00:00Z')], now)).toEqual([{
      reference: 'PO-2026-000044',
      customer_type: null,
      exception_type: 'customs_hold',
      issue: 'Shipment held in customs: ASN-000044 (PO-2026-000044) at Port of Rotterdam, expected release 2026-12-12 (SKU02LW × 300)',
      urgency: 'Medium',
      responsible_party: 'Hong Kong supplier',
      next_action: 'Contact the Hong Kong supplier about the customs release of ASN-000044',
    }]);
  });

  it('is High once the expected release date has passed', () => {
    const [alert] = buildCustomsAlerts([hold('ASN-000044', 'SKU02LW', '2026-12-01T10:00:00Z', 'Port of Rotterdam', '2026-12-05')], now);
    expect(alert.urgency).toBe('High');
    expect(alert.next_action).toBe('The expected release date has passed: ask the Hong Kong supplier for a new release date of ASN-000044');
  });

  it('closes with the release', () => {
    expect(buildCustomsAlerts([hold('ASN-000044', 'SKU02LW', '2026-12-07T10:00:00Z'), release('ASN-000044', 'SKU02LW', '2026-12-08T09:00:00Z')], now)).toEqual([]);
  });

  it('shows one alert per held shipment', () => {
    const alerts = buildCustomsAlerts([hold('ASN-000044', 'SKU02LW', '2026-12-07T10:00:00Z'), hold('ASN-000046', 'SKU03MP', '2026-12-07T11:00:00Z', 'Schiphol', '2026-12-10')], now);
    expect(alerts.map((alert) => alert.reference)).toEqual(['PO-2026-000046', 'PO-2026-000044']);
  });

  it('shows a DHL stuck_in_customs alert and closes it once DHL marks it in_transit', () => {
    const stuck = event('stuck_in_customs', '2026-12-08T08:00:00Z', {
      order_number: 'PO-2026-000045',
      shipment_id: 'SHP-000301',
      leg: 'hk_to_warehouse',
      reason: 'stuck_in_customs',
    }, 'dhl');
    const resumed = event('in_transit', '2026-12-08T09:00:00Z', {
      order_number: 'PO-2026-000045',
      shipment_id: 'SHP-000301',
      leg: 'hk_to_warehouse',
      eta: '2026-12-15T16:00:00Z',
    }, 'dhl');

    expect(buildCustomsAlerts([stuck], now)).toEqual([{
      reference: 'PO-2026-000045',
      customer_type: null,
      exception_type: 'customs_hold',
      issue: 'Shipment stuck in customs: SHP-000301 (PO-2026-000045)',
      urgency: 'Medium',
      responsible_party: 'DHL',
      next_action: 'Contact DHL about the customs hold on SHP-000301',
    }]);
    expect(buildCustomsAlerts([stuck, resumed], now)).toEqual([]);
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
