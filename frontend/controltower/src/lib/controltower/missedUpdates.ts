import type { OrderOverview } from './orders';
import type { OrderAlert, Urgency } from './orderAlerts';

// US-CT-08: missed status update alert.
// Every step of an order has a partner that should send the next status update (projection.ts, RESPONSIBLE_PARTNER).
// When that update does not come in time, the operator gets an alert to ask the partner, before the customer notices.

const HOUR = 3_600_000;

// How long a partner may take before the next status update is missed, per status (in hours).
// One working day per step, so the 5-day delivery promise can still be met; DHL gets two days while in transit.
export const MAX_HOURS_WITHOUT_UPDATE: Record<string, number> = {
  received_reserved: 24, // warehouse picks the blanks: sent_to_print
  sent_to_print: 24, // printing prints: printed
  printed_ready: 24, // DHL picks up: picked_up
  picked_up: 24, // DHL starts the transport: in_transit
  in_transit: 48, // DHL delivers: delivered
};

const PARTNER_NAMES: Record<string, string> = {
  warehouse: 'Warehouse',
  printing: 'Printing',
  dhl: 'DHL',
};

function partnerName(partner: string | null): string {
  return partner ? (PARTNER_NAMES[partner] ?? partner) : 'Operations coordinator';
}

// Exact hours since the last status update (24h 30m is 24.5), not rounded, so the alert starts right after
// the limit and not one hour later; null when the time cannot be read
export function hoursSinceUpdate(order: OrderOverview, now: Date): number | null {
  const last = Date.parse(order.last_update_at);
  if (Number.isNaN(last)) return null;
  return (now.getTime() - last) / HOUR;
}

// Medium once the update is missed, High when it is more than twice as late as allowed
export function missedUpdateUrgency(hours: number, maxHours: number): Urgency {
  return hours > 2 * maxHours ? 'High' : 'Medium';
}

// One alert per open order whose next status update is missed.
// Orders with an open exception are left out: their own alert (e.g. In customs, Print breakdown) already
// explains the wait and names the partner. Delivered orders need no further update.
export function buildMissedUpdateAlerts(orders: OrderOverview[], now = new Date()): OrderAlert[] {
  return orders.flatMap((order) => {
    const maxHours = MAX_HOURS_WITHOUT_UPDATE[order.status];
    if (maxHours === undefined || order.open_exceptions.length > 0) return [];
    const hours = hoursSinceUpdate(order, now);
    if (hours === null || hours <= maxHours) return [];

    const partner = partnerName(order.responsible_partner);
    return [{
      order_number: order.order_number,
      exception_type: 'missed_status_update',
      issue: `No status update from ${partner} for ${Math.floor(hours)} hours (status ${order.status.replaceAll('_', ' ')}, expected within ${maxHours} hours)`,
      urgency: missedUpdateUrgency(hours, maxHours),
      responsible_party: partner,
      next_action: `Ask ${partner} for the status of ${order.order_number}`,
    }];
  });
}
