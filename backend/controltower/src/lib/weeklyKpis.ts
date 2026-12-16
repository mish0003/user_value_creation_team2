type Row = {
    messageType: string;
    sentAt: Date;
    envelope: string;
    messageId: string;
};
type Order = {
    orderNumber: string;
    promisedDeliveryDate: string;
    status: string;
};
export interface Evidence {
    reference: string;
    order_number: string | null;
    value: number | null;
}
export interface WeekKpi {
    week: string;
    delivered_orders: number;
    on_time_delivery_rate: number | null;
    cycle_time_hours: number | null;
    return_rate: null;
    stock_shortages: number;
    print_turnaround_hours: number | null;
    evidence: Record<string, Evidence[]>;
}
// Promises are Dutch calendar dates; report buckets intentionally remain Monday UTC.
function deliveryDate(value: string) {
    const parts = new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value));
    const p = Object.fromEntries(parts.map(part=>[part.type,part.value]));
    return `${p.year}-${p.month}-${p.day}`;
}
function monday(value: string) { const d = new Date(value.slice(0, 10) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }
function average(rows: Evidence[]) { const values = rows.map(r => r.value).filter((v): v is number => v !== null && Number.isFinite(v)); return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null; }
export function weeklyKpis(orders: Order[], messages: Row[]) {
    const events = messages.map(row => ({ ...row, data: (JSON.parse(row.envelope) as {
            data: Record<string, unknown>;
        }).data }));
    const weeks = new Map<string, WeekKpi>();
    function bucket(time: string) {
        const key = monday(time);
        if (!weeks.has(key))
            weeks.set(key, { week: key, delivered_orders: 0, on_time_delivery_rate: null, cycle_time_hours: null, return_rate: null, stock_shortages: 0, print_turnaround_hours: null, evidence: { on_time_delivery_rate: [], cycle_time_hours: [], return_rate: [], stock_shortages: [], print_turnaround_hours: [] } });
        return weeks.get(key)!;
    }
    for (const order of orders) {
        const related = events.filter(e => e.data.order_number === order.orderNumber).sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
        const first = related.find(e => e.messageType === 'order_created');
        const delivery = related.filter(e => e.messageType === 'delivered' && typeof e.data.delivered_at === 'string' && (!e.data.leg || e.data.leg === 'print_to_customer')).sort((a, b) => String(a.data.delivered_at).localeCompare(String(b.data.delivered_at)))[0];
        if (delivery && order.status === 'delivered') {
            const time = String(delivery.data.delivered_at), week = bucket(time);
            const promiseEvent = related.filter(e => e.messageType === 'order_created' && e.sentAt <= new Date(time)).at(-1);
            const promise = String(promiseEvent?.data.promised_delivery_date ?? order.promisedDeliveryDate);
            const onTime = deliveryDate(time) <= promise ? 1 : 0;
            week.delivered_orders++;
            week.evidence.on_time_delivery_rate.push({ reference: order.orderNumber, order_number: order.orderNumber, value: onTime });
            if (first) {
                const hours = (Date.parse(time) - first.sentAt.getTime()) / 3600000;
                if (hours >= 0)
                    week.evidence.cycle_time_hours.push({ reference: order.orderNumber, order_number: order.orderNumber, value: hours });
            }
        }
        const sent = related.find(e => e.messageType === 'sent_to_print'), printed = related.find(e => e.messageType === 'printed');
        if (sent && printed && printed.sentAt >= sent.sentAt)
            bucket(printed.sentAt.toISOString()).evidence.print_turnaround_hours.push({ reference: order.orderNumber, order_number: order.orderNumber, value: (printed.sentAt.getTime() - sent.sentAt.getTime()) / 3600000 });
    }
    for (const event of events.filter(e => e.messageType === 'low_stock' || e.messageType === 'rejected_demand')) {
        const lines = event.messageType === 'low_stock' ? [event.data] : event.data.lines as {
            sku: string;
        }[];
        for (const line of lines) {
            const week = bucket(event.sentAt.toISOString());
            week.stock_shortages++;
            week.evidence.stock_shortages.push({ reference: String(line.sku), order_number: null, value: 1 });
        }
    }
    for (const week of weeks.values()) {
        const delivery = week.evidence.on_time_delivery_rate;
        week.on_time_delivery_rate = delivery.length ? delivery.reduce((s, e) => s + (e.value ?? 0), 0) / delivery.length : null;
        week.cycle_time_hours = average(week.evidence.cycle_time_hours);
        week.print_turnaround_hours = average(week.evidence.print_turnaround_hours);
    }
    return { weeks: [...weeks.values()].sort((a, b) => b.week.localeCompare(a.week)), missing_inputs: ['Return-case source is not connected; return rate is unavailable.', 'Numeric daily printing capacity is not supplied.', 'Numeric daily DHL capacity is not supplied.'], capacity: { printing: null, dhl: null }, forecast_due_orders: Object.entries(orders.filter(o => o.status !== 'delivered').reduce<Record<string, number>>((map, o) => { map[o.promisedDeliveryDate] = (map[o.promisedDeliveryDate] ?? 0) + 1; return map; }, {})).sort(([a], [b]) => a.localeCompare(b)).map(([date, orders]) => ({ date, orders })) };
}
