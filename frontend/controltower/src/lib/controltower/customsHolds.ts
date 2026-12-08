import type { ControlTowerEvent } from './alerts';

// US-CT-05: a Hong Kong shipment that customs holds (customs_hold) and has not released yet (customs_released).
// The control tower backend decides which orders get the exception in_customs; this file only finds the
// details of the hold for the alert text: where the shipment is held and when it should be released.
export interface CustomsHold {
  asn_number: string;
  po_number: string;
  customs_location: string;
  expected_release_date: string;
  skus: string[];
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
    }))
    .sort((a, b) => a.expected_release_date.localeCompare(b.expected_release_date) || a.asn_number.localeCompare(b.asn_number));
}

// The open holds that affect one order: the order (its order_created event) has a line with a held SKU
export function customsHoldsForOrder(events: ControlTowerEvent[], orderNumber: string): CustomsHold[] {
  const orderSkus = new Set(
    events
      .filter((event) => event.meta?.message_type === 'order_created' && event.data?.order_number === orderNumber)
      .flatMap((event) => skusOf(event.data)),
  );
  return openCustomsHolds(events).filter((hold) => hold.skus.some((sku) => orderSkus.has(sku)));
}

// One hold in words, e.g. "ASN-000044 (PO-2026-000044) at Port of Rotterdam, expected release 2026-12-12"
export function describeCustomsHold(hold: CustomsHold): string {
  return `${hold.asn_number} (${hold.po_number}) at ${hold.customs_location}, expected release ${hold.expected_release_date}`;
}
