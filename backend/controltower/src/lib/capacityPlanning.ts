import { z } from 'zod';
export const planningDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value;
}, 'Use a real calendar date');
export const planningPartner = z.enum(['printing', 'dhl']);
export const planningInput = z.object({
  planned_orders: z.number().int().min(0).max(1000000),
  updated_by: z.string().trim().min(1).max(100),
}).strict();
export function planningRange(from: string, to: string) {
  const start = Date.parse(planningDate.parse(from)), end = Date.parse(planningDate.parse(to));
  if (end < start || end - start > 30 * 86400000) throw new RangeError('Choose a range of 1 to 31 days.');
  return Array.from({length: (end-start)/86400000+1}, (_,i) => new Date(start+i*86400000).toISOString().slice(0,10));
}
export function capacityComparison(demand: number, plannedOrders: number | null) {
  return { planned_orders: plannedOrders, over_capacity: plannedOrders === null ? null : demand > plannedOrders };
}
