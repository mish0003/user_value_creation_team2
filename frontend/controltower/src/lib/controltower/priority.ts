import type { Urgency } from './orderAlerts';
const rank: Record<Urgency, number> = { High: 0, Medium: 1, Low: 2, 'Urgency not set': 3 };
export function comparePriority(a: {
    urgency: Urgency;
    customer_type?: string | null;
}, b: {
    urgency: Urgency;
    customer_type?: string | null;
}) {
    return rank[a.urgency] - rank[b.urgency] || Number(b.customer_type === 'B2B') - Number(a.customer_type === 'B2B');
}
