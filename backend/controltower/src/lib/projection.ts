import type { EventType, ValidEvent } from './eventSchemas.js';

// The order lifecycle from contracts.md, section 3, in order. The status only moves forward:
// an event that arrives late (e.g. sent_to_print after in_transit) is stored in the feed but does not move the status back.
export const STATUSES = ['received_reserved', 'sent_to_print', 'printed_ready', 'picked_up', 'in_transit', 'delivered'] as const;
export type Status = (typeof STATUSES)[number];

// Which event sets which status
const STATUS_BY_EVENT: Partial<Record<EventType, Status>> = {
  order_created: 'received_reserved',
  sent_to_print: 'sent_to_print',
  printed: 'printed_ready',
  picked_up: 'picked_up',
  in_transit: 'in_transit',
  delivered: 'delivered',
};

// The partner that has to act next at each status; null when nothing is left to do
export const RESPONSIBLE_PARTNER: Record<Status, string | null> = {
  received_reserved: 'warehouse',
  sent_to_print: 'printing',
  printed_ready: 'dhl',
  picked_up: 'dhl',
  in_transit: 'dhl',
  delivered: null,
};

// Which exceptions an event opens or closes (contracts.md, section 3)
const OPENS: Partial<Record<EventType, string>> = {
  print_breakdown: 'print_breakdown',
  delivery_failed: 'failed_delivery',
  shipment_unknown: 'shipment_unknown',
};
const CLOSES: Partial<Record<EventType, string>> = {
  print_repaired: 'print_breakdown',
  in_transit: 'failed_delivery',
  delivered: 'failed_delivery',
};

// Events that only go to the feed and never touch an order.
// low_stock, low_stock_resolved and goods_received are about a SKU, not an order:
// the dashboard turns them into the low-stock alert (US-CT-03).
const FEED_ONLY: EventType[] = ['rejected_demand', 'po_dispatched', 'low_stock', 'low_stock_resolved', 'goods_received'];

// The order fields the projection keeps, as in the Prisma Order model
export interface OrderState {
  orderNumber: string;
  customerType: string;
  status: string;
  openExceptions: string; // JSON array of exception types
  promisedDeliveryDate: string;
  lastUpdateAt: Date;
  responsiblePartner: string | null;
}

// Dates are YYYY-MM-DD, so the later one is also the larger string
function laterDate(a: string, b: string): string {
  return b > a ? b : a;
}

function statusRank(status: string): number {
  return STATUSES.indexOf(status as Status);
}

// Returns the new state of one order after an event, or null when the event does not change that order.
// `current` is null when the control tower does not know the order yet.
export function applyEvent(current: OrderState | null, event: ValidEvent, orderNumber: string): OrderState | null {
  const type = event.meta.message_type;
  if (FEED_ONLY.includes(type)) return null;

  // Non-customer DHL legs (hk_to_warehouse, warehouse_to_printing) stay in the event feed
  // so they do not mark the customer order as delivered before printing finishes.
  if (event.meta.source === 'dhl' && event.data.leg && event.data.leg !== 'print_to_customer') {
    return null;
  }

  const sentAt = new Date(event.meta.sent_at);

  if (current === null) {
    // Only order_created creates an order. Other events for an unknown order are kept in the feed only (contracts.md, section 6).
    if (type !== 'order_created') return null;
    return {
      orderNumber,
      customerType: event.data.customer_type as string,
      status: 'received_reserved',
      openExceptions: '[]',
      promisedDeliveryDate: event.data.promised_delivery_date as string,
      lastUpdateAt: sentAt,
      responsiblePartner: RESPONSIBLE_PARTNER.received_reserved,
    };
  }

  const next: OrderState = { ...current };

  if (type === 'order_created') {
    // A resent order_created with a new message_id: refresh the order details, but never reset the status,
    // and never move a promised date that a failed delivery already pushed back (US-CT-23)
    next.customerType = event.data.customer_type as string;
    next.promisedDeliveryDate = laterDate(current.promisedDeliveryDate, event.data.promised_delivery_date as string);
  }

  // US-CT-23: a failed delivery moves the promised date to the next delivery attempt, when that is later.
  // The web shop shows the new date on My orders (it asks GET /orders/{order_number}).
  if (type === 'delivery_failed' && current.status !== 'delivered') {
    next.promisedDeliveryDate = laterDate(next.promisedDeliveryDate, event.data.next_attempt_date as string);
  }

  const newStatus = STATUS_BY_EVENT[type];
  if (newStatus && statusRank(newStatus) > statusRank(current.status)) {
    next.status = newStatus;
    next.responsiblePartner = RESPONSIBLE_PARTNER[newStatus];
  }

  const exceptions = new Set<string>(JSON.parse(current.openExceptions) as string[]);
  const opened = OPENS[type];
  const closed = CLOSES[type];
  if (opened && sentAt >= current.lastUpdateAt && !(['delivery_failed','shipment_unknown'].includes(type) && current.status === 'delivered')) exceptions.add(opened);
  if (closed && sentAt >= current.lastUpdateAt) exceptions.delete(closed);
  if(['in_transit','delivered'].includes(type) && sentAt >= current.lastUpdateAt) exceptions.delete('shipment_unknown');
  next.openExceptions = JSON.stringify([...exceptions]);

  // last_update_at is the time of the newest event for the order; an older, late event does not move it back
  if (sentAt > current.lastUpdateAt) next.lastUpdateAt = sentAt;

  return next;
}
