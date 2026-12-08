import type { ControlTowerEvent } from './alerts';
export function capacityDates(orderNumber: string, events: ControlTowerEvent[]) {
    const latest = new Map<string, ControlTowerEvent>();
    for (const event of [...events].reverse()) {
        if (!['capacity_shortage', 'capacity_shortage_ended'].includes(event.meta.message_type) || !Array.isArray(event.data.affected_order_numbers) || !event.data.affected_order_numbers.includes(orderNumber) || typeof event.data.capacity_date !== 'string')
            continue;
        const previous = latest.get(event.data.capacity_date);
        if (!previous || Date.parse(event.meta.sent_at) >= Date.parse(previous.meta.sent_at))
            latest.set(event.data.capacity_date, event);
    }
    return [...latest].filter(([, e]) => e.meta.message_type === 'capacity_shortage').map(([date]) => date).sort();
}
