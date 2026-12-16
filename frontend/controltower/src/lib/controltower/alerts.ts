import { formatTimestamp } from './time';
import { api } from '#lib/api.js';
import type { OrderOverview } from './orders';

export interface ControlTowerEvent {
  meta: {
    message_id?: string;
    message_type: string;
    source: string;
    sent_at: string;
  };
  data: Record<string, unknown>;
}

export interface FailedDeliveryAlert {
  order_number: string;
  customer_type: 'B2C' | 'B2B';
  shipment_id: string | null;
  reason: string;
  next_attempt_date: string | null;
  responsible_partner: string;
  next_action: string;
}

type ApiRequester = (path: string, options?: RequestInit) => Promise<unknown>;

export function formatReason(reason: string): string {
  if (reason === 'incorrect_address') return 'Incorrect address';
  if (reason === 'customer_not_home') return 'Customer not home';
  return reason.replaceAll('_', ' ');
}

export function getEventReference(ev: ControlTowerEvent): string {
  if (typeof ev.data?.order_number === 'string') return ev.data.order_number;
  if (typeof ev.data?.po_number === 'string') return ev.data.po_number;
  if (typeof ev.data?.sku === 'string') return ev.data.sku;
  // US-CT-33: rejected demand has no order yet, so its own reference is the requested SKUs
  if (Array.isArray(ev.data?.lines)) {
    const skus = (ev.data.lines as { sku?: unknown }[]).map((line) => line.sku).filter((sku) => typeof sku === 'string');
    if (skus.length > 0) return [...new Set(skus)].join(', ');
  }
  return '-';
}

// US-CT-33: the order(s) a feed message is about, so the feed can link to each order.
// Most events have one order_number; a print breakdown or repair has a list of affected orders.
// Empty for messages without an order (rejected demand, dispatch notice, stock events).
export function getEventOrderNumbers(ev: ControlTowerEvent): string[] {
  if (typeof ev.data?.order_number === 'string') return [ev.data.order_number];
  if (Array.isArray(ev.data?.affected_order_numbers)) {
    const orderNumbers = (ev.data.affected_order_numbers as unknown[]).filter((orderNumber): orderNumber is string => typeof orderNumber === 'string');
    // Review of #245 (Mees): each order only once, because the page uses the order number as the key of each link
    return [...new Set(orderNumbers)];
  }
  return [];
}

export function formatEventDetails(ev: ControlTowerEvent): string {
  const parts: string[] = [];
  // US-CT-03: the stock events of the warehouse
  if (ev.meta?.message_type === 'low_stock') {
    parts.push(`${ev.data?.available_quantity} available, reorder point ${ev.data?.reorder_point}`);
  }
  if (ev.meta?.message_type === 'low_stock_resolved') {
    parts.push(`back to ${ev.data?.available_quantity} available, reorder point ${ev.data?.reorder_point}`);
  }
  // US-CT-06: a Hong Kong dispatch notice shows what is on its way to the warehouse; the ETA follows below
  if (ev.meta?.message_type === 'po_dispatched' && Array.isArray(ev.data?.lines)) {
    parts.push((ev.data.lines as { sku?: unknown; quantity?: unknown }[]).map((line) => `${line.sku} × ${line.quantity}`).join(', '));
  }
  if (ev.meta?.message_type === 'goods_received' && Array.isArray(ev.data?.lines)) {
    parts.push((ev.data.lines as { sku?: unknown; quantity?: unknown }[]).map((line) => `${line.sku} × ${line.quantity}`).join(', '));
  }
  // US-CT-05: which Hong Kong shipment customs holds or released, where, and until when
  if (ev.meta?.message_type === 'customs_hold') {
    parts.push(`${ev.data?.asn_number} held at ${ev.data?.customs_location}, expected release ${ev.data?.expected_release_date}`);
  }
  if (ev.meta?.message_type === 'customs_released') parts.push(`${ev.data?.asn_number} released`);
  if (typeof ev.data?.shipment_id === 'string') parts.push(ev.data.shipment_id);
  if (typeof ev.data?.reason === 'string') parts.push(formatReason(ev.data.reason));
  if (typeof ev.data?.next_attempt_date === 'string') parts.push(`next: ${formatTimestamp(ev.data.next_attempt_date)}`);
  if (typeof ev.data?.eta === 'string') parts.push(`eta: ${formatTimestamp(ev.data.eta)}`);
  return parts.join(', ') || '-';
}

function getNextAction(reason: string, nextAttemptDate: string | null): string {
  if (reason === 'incorrect_address') {
    return nextAttemptDate
      ? `Contact customer to fix address before ${nextAttemptDate}`
      : 'Contact customer to fix delivery address';
  }
  return nextAttemptDate
    ? `Contact customer before the next delivery attempt on ${nextAttemptDate}`
    : 'Contact DHL and the customer to confirm the next delivery attempt';
}

export function buildFailedDeliveryAlerts(
  orders: OrderOverview[],
  events: ControlTowerEvent[],
): FailedDeliveryAlert[] {
  const alerts: FailedDeliveryAlert[] = [];

  for (const order of orders) {
    if (!order.open_exceptions.includes('failed_delivery')) continue;

    const latestEvent = events.find(
      (ev) => ev.meta?.message_type === 'delivery_failed' && ev.data?.order_number === order.order_number,
    );

    const reason = typeof latestEvent?.data?.reason === 'string' ? latestEvent.data.reason : 'unknown';
    const nextAttemptDate =
      typeof latestEvent?.data?.next_attempt_date === 'string' ? latestEvent.data.next_attempt_date : null;
    const shipmentId =
      typeof latestEvent?.data?.shipment_id === 'string' ? latestEvent.data.shipment_id : null;

    alerts.push({
      order_number: order.order_number,
      customer_type: order.customer_type,
      shipment_id: shipmentId,
      reason,
      next_attempt_date: nextAttemptDate,
      responsible_partner: 'DHL',
      next_action: getNextAction(reason, nextAttemptDate),
    });
  }

  // B2B alerts first
  return alerts.sort((a, b) => (a.customer_type === b.customer_type ? 0 : a.customer_type === 'B2B' ? -1 : 1));
}

export async function loadEventFeed(requester: ApiRequester = api) {
  try {
    const payload = await requester('/controltower/api/events', { signal: AbortSignal.timeout(5000) });
    const body = payload as { data?: { events?: unknown } } | null;
    const events = body?.data?.events;
    if (!Array.isArray(events) || !events.every((event) => event && typeof event === 'object'
      && typeof event.meta?.message_type === 'string' && typeof event.meta?.source === 'string'
      && typeof event.meta?.sent_at === 'string' && event.data && typeof event.data === 'object')) {
      throw new Error('Invalid event feed');
    }
    return { events: events as ControlTowerEvent[], unavailable: false };
  } catch {
    return { events: [] as ControlTowerEvent[], unavailable: true };
  }
}

// Keep the existing array-only loader for callers that do not display feed health.
export async function loadEvents(requester: ApiRequester = api): Promise<ControlTowerEvent[]> {
  return (await loadEventFeed(requester)).events;
}

export async function loadFailedDeliveryEvents(requester: ApiRequester = api): Promise<ControlTowerEvent[]> {
  return loadEvents(requester);
}