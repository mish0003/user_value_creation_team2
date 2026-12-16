import { api } from '#lib/api.js';
import type { Role } from './role';
export type Metric = 'on_time_delivery_rate' | 'cycle_time_hours' | 'return_rate' | 'stock_shortages' | 'print_turnaround_hours';
export interface Evidence {
    reference: string;
    order_number: string | null;
    value: number | null;
}
export interface Week {
    week: string;
    delivered_orders: number;
    on_time_delivery_rate: number | null;
    cycle_time_hours: number | null;
    return_rate: number | null;
    stock_shortages: number;
    print_turnaround_hours: number | null;
    evidence: Record<Metric, Evidence[]>;
}
export interface Report {
    weeks: Week[];
    missing_inputs: string[];
    forecast_due_orders: {
        date: string;
        orders: number;
    }[];
}
export const metricNames: Record<Metric, string> = { on_time_delivery_rate: 'On-time delivery rate', cycle_time_hours: 'Average order cycle time', return_rate: 'Return rate', stock_shortages: 'Stock shortage reports', print_turnaround_hours: 'Average print turnaround' };
export function formatMetric(key: Metric, value: number | null) {
    if (value === null)
        return 'Not available';
    if (key.endsWith('_rate'))
        return `${(value * 100).toFixed(1)}%`;
    if (key.endsWith('_hours'))
        return `${value.toFixed(1)} hours`;
    return String(value);
}
export async function loadManagement(role: Role, requester: typeof api = api): Promise<Report> {
    if (role !== 'supervisor')
        throw new Error('Supervisor role required');
    return (await requester('/controltower/api/management/kpis?role=supervisor', { signal: AbortSignal.timeout(5000) })).data;
}

export function formatEvidence(metric: Metric, value: number | null): string {
    if (value === null) return 'Not available';
    if (metric === 'on_time_delivery_rate') return value === 1 ? 'On time' : 'Late';
    if (metric === 'stock_shortages') return `${value} report`;
    return formatMetric(metric, value);
}
