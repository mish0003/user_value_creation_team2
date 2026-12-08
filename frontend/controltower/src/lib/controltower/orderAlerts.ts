import {capacityDates} from './deliveryExceptionDetails';
import { customsHoldsForOrder, describeCustomsHold } from './customsHolds';
import { buildFailedDeliveryAlerts, type ControlTowerEvent } from './alerts';
import type { OrderOverview } from './orders';

export type Urgency = 'Low' | 'Medium' | 'High' | 'Urgency not set';
export interface OrderAlert {
  order_number: string;
  exception_type: string;
  issue: string;
  urgency: Urgency;
  responsible_party: string;
  next_action: string;
}

const DAY = 86_400_000;
// Stakeholder guidance: on time is fine, up to two calendar days late is medium,
// and more than two days late is high. Keep the boundary here for later adjustment.
export const MEDIUM_DELAY_DAYS = 2;
function utcDay(value: string): number | null {
  const date = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? time : null;
}

export function deliveryUrgency(promisedDate: string, referenceDate: string): Urgency {
  const promised = utcDay(promisedDate);
  const reference = utcDay(referenceDate);
  if (promised === null || reference === null) return 'Urgency not set';
  const delay = (reference - promised) / DAY;
  if (delay <= 0) return 'Low';
  return delay <= MEDIUM_DELAY_DAYS ? 'Medium' : 'High';
}

function latestEvent(events: ControlTowerEvent[], orderNumber: string, type: string) {
  return events.filter((event) => event.meta.message_type === type && event.data.order_number === orderNumber)
    .sort((a, b) => Date.parse(b.meta.sent_at) - Date.parse(a.meta.sent_at))[0];
}

function urgencyFor(order: OrderOverview, events: ControlTowerEvent[], now: Date): Urgency {
  if (order.status === 'delivered') {
    const delivered = latestEvent(events, order.order_number, 'delivered')?.data.delivered_at;
    return typeof delivered === 'string' ? deliveryUrgency(order.promised_delivery_date, delivered) : 'Urgency not set';
  }
  const eta = latestEvent(events, order.order_number, 'in_transit')?.data.eta;
  const today = now.toISOString().slice(0, 10);
  // ETA can increase expected delay, but must not hide days an undelivered order is already overdue.
  const reference = typeof eta === 'string' && (utcDay(eta) ?? -Infinity) > (utcDay(today) ?? 0) ? eta : today;
  return deliveryUrgency(order.promised_delivery_date, reference);
}

// US-CT-11: the expected repair time from the newest print_breakdown event for this order.
// A breakdown event lists all affected orders in affected_order_numbers (not in order_number).
export function expectedRepairTime(events: ControlTowerEvent[], orderNumber: string): string | null {
  const breakdown = events
    .filter((event) => event.meta.message_type === 'print_breakdown')
    .filter((event) => Array.isArray(event.data.affected_order_numbers) && event.data.affected_order_numbers.includes(orderNumber))
    .sort((a, b) => Date.parse(b.meta.sent_at) - Date.parse(a.meta.sent_at))[0];
  const repairAt = breakdown?.data.expected_repair_at;
  if (typeof repairAt !== 'string' || Number.isNaN(Date.parse(repairAt))) return null;
  // Shown in Dutch time, because the print shop is in the Netherlands: "4 Dec 2026, 14:00"
  return new Date(repairAt).toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function buildOrderAlerts(orders: OrderOverview[], events: ControlTowerEvent[], now = new Date()): OrderAlert[] {
  const failed = buildFailedDeliveryAlerts(orders, [...events].sort((a, b) => Date.parse(b.meta.sent_at) - Date.parse(a.meta.sent_at)));
  return orders.flatMap((order) => order.open_exceptions.map((type) => {
    const details: Record<string, [string, string, string]> = {
      out_of_stock: ['Stock shortage', 'Warehouse', 'Contact warehouse to arrange replenishment'],
      in_customs: ['Shipment held in customs', 'Hong Kong supplier', 'Contact supplier to resolve the customs hold'],
      print_breakdown: ['Printing machine breakdown', 'Printing', 'Contact printing to confirm repair time and affected orders'],
      shipment_unknown: ['Shipment location unknown', 'DHL', 'Contact DHL to locate the package and confirm recovery'],
      carrier_capacity_shortage: ['Carrier capacity shortage', 'DHL', 'Contact DHL to arrange delivery capacity'],
      return: ['Return follow-up', 'Operations coordinator', 'Review the return and agree a reprint or refund'],
      missed_status_update: ['Partner status update missing', order.responsible_partner ?? 'Operations coordinator', 'Contact the responsible partner to request a status update'],
      late_delivery: ['Delivery delayed', order.responsible_partner ?? 'Operations coordinator', 'Contact the responsible partner to confirm the delivery plan'],
    };
    let [issue, owner, action] = details[type] ?? [type.replaceAll('_', ' ') || 'Unspecified exception', order.responsible_partner ?? 'Operations coordinator', 'Review this exception with the responsible partner'];
    if(type==='carrier_capacity_shortage'){const dates=capacityDates(order.order_number,events);issue+=dates.length?` on ${dates.join(', ')}`:'';}
    if (type === 'failed_delivery') {
      const alert = failed.find((item) => item.order_number === order.order_number)!;
      issue = `Failed delivery: ${alert.reason.replaceAll('_', ' ')}`;
      owner = alert.responsible_partner;
      action = alert.next_action;
    }
    // US-CT-05: where the shipment is held and when customs should release it
    if (type === 'in_customs') {
      const holds = customsHoldsForOrder(events, order.order_number);
      if (holds.length > 0) issue = `Shipment held in customs: ${holds.map(describeCustomsHold).join('; ')}`;
    }
    if (type === 'print_breakdown') {
      const repairTime = expectedRepairTime(events, order.order_number);
      if (repairTime) issue = `Printing machine breakdown – expected repair: ${repairTime}`;
    }
    return { order_number: order.order_number, exception_type: type, issue, urgency: urgencyFor(order, events, now), responsible_party: owner, next_action: action };
  }));
}
