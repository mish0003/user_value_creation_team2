// US-CT-05: the exception "In customs" (CT-06) on the orders a customs hold affects.
//
// Hong Kong only knows its purchase orders and shipments, not our customer orders. So customs_hold names the
// shipment (asn_number) and its SKUs, and the control tower decides which orders are affected:
// every order that still waits in the warehouse (status received_reserved) and needs one of those SKUs.
// Once an order is sent to print its blanks are picked, so the hold no longer affects it.
//
// A hold stays open until a customs_released for the same asn_number comes in.

export const CUSTOMS_EVENTS = ['customs_hold', 'customs_released'] as const;

// The only status in which an order still waits for stock
export const STATUS_AFFECTED_BY_CUSTOMS = 'received_reserved';

// A stored event, as the events table keeps it
export interface StoredEvent {
  id: number;
  messageType: string;
  sentAt: Date;
  envelope: string; // the original message (meta + data) as JSON text
}

function dataOf(event: StoredEvent): Record<string, unknown> {
  return (JSON.parse(event.envelope) as { data: Record<string, unknown> }).data;
}

// The SKUs in the lines of an event (order_created, customs_hold), each SKU once
export function skusOf(data: Record<string, unknown>): string[] {
  if (!Array.isArray(data.lines)) return [];
  const skus = (data.lines as { sku?: unknown }[]).map((line) => line.sku).filter((sku): sku is string => typeof sku === 'string');
  return [...new Set(skus)];
}

// The orders a customs hold affects: their order_created event has a line with a held SKU.
// `orderCreatedEvents` must only hold the order_created events of orders that still wait (received_reserved).
export function ordersNeedingSkus(orderCreatedEvents: StoredEvent[], heldSkus: string[]): string[] {
  const affected = new Set<string>();
  for (const event of orderCreatedEvents) {
    const data = dataOf(event);
    if (typeof data.order_number === 'string' && skusOf(data).some((sku) => heldSkus.includes(sku))) {
      affected.add(data.order_number);
    }
  }
  return [...affected].sort();
}

// The asn_numbers of the holds that are still open in a list of customs events:
// per shipment the newest event counts (same sent_at: the one stored last), and an open shipment's newest event is a hold.
export function openCustomsHolds(events: StoredEvent[]): string[] {
  const latest = new Map<string, { open: boolean; time: number; id: number }>();
  for (const event of events) {
    const asnNumber = dataOf(event).asn_number;
    if (typeof asnNumber !== 'string') continue;
    const previous = latest.get(asnNumber);
    const time = event.sentAt.getTime();
    if (!previous || time > previous.time || (time === previous.time && event.id > previous.id)) {
      latest.set(asnNumber, { open: event.messageType === 'customs_hold', time, id: event.id });
    }
  }
  return [...latest].filter(([, state]) => state.open).map(([asnNumber]) => asnNumber).sort();
}

// The orders the holds of one shipment marked, so its customs_released can close them again.
// Each hold event stores its affected orders in order_numbers (a JSON array as text).
export function ordersMarkedForShipment(holdEvents: (StoredEvent & { orderNumbers: string })[], asnNumber: string): string[] {
  const marked = new Set<string>();
  for (const event of holdEvents) {
    if (dataOf(event).asn_number !== asnNumber) continue;
    for (const orderNumber of JSON.parse(event.orderNumbers) as string[]) marked.add(orderNumber);
  }
  return [...marked].sort();
}
