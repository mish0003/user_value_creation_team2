import type { ControlTowerEvent } from './alerts';
import type { Urgency } from './orderAlerts';

// US-CT-05: a Hong Kong shipment that customs holds (customs_hold) and has not released yet (customs_released).
// A hold is a supply problem, not an order problem (review of #253): the warehouse only accepts an order after it
// reserved the stock, so no order waits for the shipment. The dashboard shows one alert per held shipment, and the
// low-stock alert of its SKUs says the replenishment is held.
export interface CustomsHold {
  asn_number: string;
  po_number: string;
  customs_location: string;
  expected_release_date: string;
  skus: string[];
  // e.g. ['SKU02LW × 300']
  contents: string[];
}

function sentAt(event: ControlTowerEvent): number {
  return Date.parse(event.meta.sent_at);
}

function skusOf(data: Record<string, unknown> | undefined): string[] {
  const lines = Array.isArray(data?.lines) ? (data.lines as { sku?: unknown }[]) : [];
  return [...new Set(lines.map((line) => line.sku).filter((sku): sku is string => typeof sku === 'string'))];
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

// The shipments still held in customs: per asn_number the newest customs event is a hold
export function openCustomsHolds(events: ControlTowerEvent[]): CustomsHold[] {
  const latest = new Map<string, ControlTowerEvent>();
  for (const event of events) {
    if (event.meta?.message_type !== 'customs_hold' && event.meta?.message_type !== 'customs_released') continue;
    const asnNumber = event.data?.asn_number;
    if (typeof asnNumber !== 'string') continue;
    const previous = latest.get(asnNumber);
    if (!previous || sentAt(event) > sentAt(previous)) latest.set(asnNumber, event);
  }
  return [...latest.values()]
    .filter((event) => event.meta.message_type === 'customs_hold')
    .map((event) => ({
      asn_number: event.data.asn_number as string,
      po_number: text(event.data.po_number, 'unknown PO'),
      customs_location: text(event.data.customs_location, 'an unknown location'),
      expected_release_date: text(event.data.expected_release_date, 'unknown'),
      skus: skusOf(event.data),
      contents: (Array.isArray(event.data.lines) ? (event.data.lines as { sku?: unknown; quantity?: unknown }[]) : [])
        .filter((line) => typeof line.sku === 'string')
        .map((line) => `${line.sku} × ${line.quantity}`),
    }))
    .sort((a, b) => a.expected_release_date.localeCompare(b.expected_release_date) || a.asn_number.localeCompare(b.asn_number));
}

// One hold in words, e.g. "ASN-000044 (PO-2026-000044) at Port of Rotterdam, expected release 2026-12-12"
export function describeCustomsHold(hold: CustomsHold): string {
  return `${hold.asn_number} (${hold.po_number}) at ${hold.customs_location}, expected release ${hold.expected_release_date}`;
}

// One dashboard alert per held shipment, in the same shape as the other alerts (US-CT-09): issue, urgency,
// responsible party and next action. Urgency is Medium, and High once the expected release date has passed.
export interface CustomsAlert {
  reference: string;
  customer_type: null;
  exception_type: 'customs_hold';
  issue: string;
  urgency: Urgency;
  responsible_party: string;
  next_action: string;
}

function openDhlCustomsAlerts(events: ControlTowerEvent[]): CustomsAlert[] {
  const latest = new Map<string, ControlTowerEvent>();
  for (const event of events) {
    if (event.meta?.source !== 'dhl') continue;
    const type = event.meta.message_type;
    if (type !== 'stuck_in_customs' && type !== 'in_transit' && type !== 'delivered') continue;
    const shipmentId = event.data?.shipment_id;
    if (typeof shipmentId !== 'string') continue;
    const previous = latest.get(shipmentId);
    if (!previous || sentAt(event) > sentAt(previous)) latest.set(shipmentId, event);
  }
  return [...latest.values()]
    .filter((event) => event.meta.message_type === 'stuck_in_customs')
    .map((event) => {
      const shipmentId = event.data.shipment_id as string;
      const orderNumber = text(event.data.order_number, 'unknown PO');
      return {
        reference: orderNumber,
        customer_type: null,
        exception_type: 'customs_hold' as const,
        issue: `Shipment stuck in customs: ${shipmentId} (${orderNumber})`,
        urgency: 'Medium' as const,
        responsible_party: 'DHL',
        next_action: `Contact DHL about the customs hold on ${shipmentId}`,
      };
    })
    .sort((a, b) => a.reference.localeCompare(b.reference));
}

export function buildCustomsAlerts(events: ControlTowerEvent[], now = new Date()): CustomsAlert[] {
  const today = now.toISOString().slice(0, 10);
  const hkAlerts: CustomsAlert[] = openCustomsHolds(events).map((hold) => {
    const overdue = /^\d{4}-\d{2}-\d{2}$/.test(hold.expected_release_date) && hold.expected_release_date < today;
    return {
      reference: hold.po_number,
      customer_type: null,
      exception_type: 'customs_hold',
      issue: `Shipment held in customs: ${describeCustomsHold(hold)}${hold.contents.length > 0 ? ` (${hold.contents.join(', ')})` : ''}`,
      urgency: overdue ? 'High' : 'Medium',
      responsible_party: 'Hong Kong supplier',
      next_action: overdue
        ? `The expected release date has passed: ask the Hong Kong supplier for a new release date of ${hold.asn_number}`
        : `Contact the Hong Kong supplier about the customs release of ${hold.asn_number}`,
    };
  });
  return [...hkAlerts, ...openDhlCustomsAlerts(events)];
}
