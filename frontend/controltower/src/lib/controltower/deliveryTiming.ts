import type { OrderOverview } from './orders';
import type { ControlTowerEvent } from './alerts';
import { deliveryUrgency, type OrderAlert } from './orderAlerts';
const DAY = 86400000;
export const LATE_LEAD_TIME_FACTOR = 1.2;
function calendarDate(value: string): string {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
    const p = Object.fromEntries(parts.map(part=>[part.type,part.value]));
    return `${p.year}-${p.month}-${p.day}`;
}
function day(value: string) { return Date.parse(calendarDate(value) + 'T00:00:00Z'); }
// Match the webshop promise calendar: Monday–Friday, no public-holiday exclusions.
export function workingDaysBetween(start: string, end: string): number {
    const a = day(start), b = day(end);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a)
        return 0;
    const total = Math.floor((b - a) / DAY), weeks = Math.floor(total / 7);
    let count = weeks * 5;
    for (let i = weeks * 7 + 1; i <= total; i++) {
        const weekday = new Date(a + i * DAY).getUTCDay();
        if (weekday !== 0 && weekday !== 6)
            count++;
    }
    return count;
}
function newest(events: ControlTowerEvent[], order: string, type: string) {
    return events.filter(e => e.data.order_number === order && e.meta.message_type === type && e.meta.source === 'dhl' && (!e.data.leg || e.data.leg === 'print_to_customer'))
        .sort((a, b) => Date.parse(b.meta.sent_at) - Date.parse(a.meta.sent_at))[0];
}
export function deliveryTiming(order: OrderOverview, events: ControlTowerEvent[], now = new Date()) {
    const created = events.filter(e => e.meta.message_type === 'order_created' && e.data.order_number === order.order_number)
        .sort((a, b) => Date.parse(a.meta.sent_at) - Date.parse(b.meta.sent_at))[0];
    const eta = order.eta ?? newest(events, order.order_number, 'in_transit')?.data.eta;
    const delivered = order.delivered_at ?? newest(events, order.order_number, 'delivered')?.data.delivered_at;
    const today = calendarDate(now.toISOString());
    const reference = order.status === 'delivered' && typeof delivered === 'string' ? delivered :
        typeof eta === 'string' && day(eta) > day(today) ? eta : today;
    const overdue = (order.status === 'delivered' ? day(reference) : day(today)) > day(order.promised_delivery_date);
    const forecastLate = typeof eta === 'string' && day(eta) > day(order.promised_delivery_date);
    const health = overdue ? 'Overdue' : forecastLate || order.open_exceptions.length > 0 ? 'At risk' : 'On time';
    const promisedDays = created ? workingDaysBetween(created.meta.sent_at, order.promised_delivery_date) : null;
    const elapsedDays = created ? workingDaysBetween(created.meta.sent_at, reference) : null;
    const lateAlert = promisedDays !== null && promisedDays > 0 && elapsedDays !== null && elapsedDays > promisedDays * LATE_LEAD_TIME_FACTOR;
    const outcome = order.status === 'delivered'
        ? typeof delivered === 'string' && Number.isFinite(day(delivered))
            ? day(delivered) > day(order.promised_delivery_date) ? 'Delivered late' : 'Delivered on time'
            : 'Delivery time not supplied'
        : forecastLate ? 'Projected delay' : overdue ? 'Overdue - awaiting delivery' : health;
    return { outcome, health, lateAlert, promisedDays, elapsedDays, reference, urgency: deliveryUrgency(order.promised_delivery_date, reference) };
}
export function buildTimingAlerts(orders: OrderOverview[], events: ControlTowerEvent[], now = new Date()): OrderAlert[] {
    return orders.filter(order => order.status !== 'delivered' && !order.open_exceptions.includes('late_delivery')).flatMap(order => {
        const timing = deliveryTiming(order, events, now);
        return timing.lateAlert ? [{ order_number: order.order_number, exception_type: 'late_delivery',
                issue: `Delivery lead time ${timing.elapsedDays} working days exceeds the ${timing.promisedDays}-day promise by more than 20%`,
                urgency: timing.urgency, responsible_party: order.responsible_partner ?? 'Operations coordinator',
                next_action: 'Contact the responsible partner to confirm the delivery plan' }] : [];
    });
}
