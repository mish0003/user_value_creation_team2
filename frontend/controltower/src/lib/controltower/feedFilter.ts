import type { ControlTowerEvent } from './alerts';

// US-CT-07: filter the message feed (activity log) by the partner that sent the message.
// The partners that send events to the control tower (backend: SERVICES in routes/events.ts), in supply chain order.
export const FEED_PARTNERS: readonly { source: string; label: string }[] = [
  { source: 'webshop', label: 'Web shop' },
  { source: 'warehouse', label: 'Warehouse' },
  { source: 'hongkong', label: 'Hong Kong supplier' },
  { source: 'printing', label: 'Printing' },
  { source: 'dhl', label: 'DHL' },
];

// The value of the filter that shows every message
export const ALL_PARTNERS = '';

// The partner as the operator reads it, e.g. 'hongkong' -> 'Hong Kong supplier'; an unknown source stays as it is
export function partnerLabel(source: string): string {
  return FEED_PARTNERS.find((partner) => partner.source === source)?.label ?? source;
}

// The messages of one partner, still newest first; ALL_PARTNERS gives every message
export function filterEventsByPartner(events: ControlTowerEvent[], source: string): ControlTowerEvent[] {
  if (source === ALL_PARTNERS) return events;
  return events.filter((event) => event.meta?.source === source);
}

// The choices of the filter with the number of messages each, e.g. 'Hong Kong supplier (3)'.
// Every partner is listed, also with 0 messages, so the list does not jump while messages come in.
export function partnerOptions(events: ControlTowerEvent[]): { value: string; label: string }[] {
  const count = (source: string) => events.filter((event) => event.meta?.source === source).length;
  return [
    { value: ALL_PARTNERS, label: `All partners (${events.length})` },
    ...FEED_PARTNERS.map((partner) => ({ value: partner.source, label: `${partner.label} (${count(partner.source)})` })),
  ];
}
