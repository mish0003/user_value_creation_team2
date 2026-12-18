import { api } from '#lib/api.js';
import { loadOrders, type OrderOverview } from './orders';
import { loadEventFeed, type ControlTowerEvent } from './alerts';
import { loadManagement, type Report } from './management';
import { deliveryTiming } from './deliveryTiming';
import type { Role } from './role';

export const PARTNERS = [
  { key: 'webshop', label: 'Web shop' },
  { key: 'hongkong', label: 'Hong Kong supplier' },
  { key: 'warehouse', label: 'Warehouse' },
  { key: 'printing', label: 'Printing' },
  { key: 'dhl', label: 'DHL' },
] as const;
export type PartnerKey = typeof PARTNERS[number]['key'] | 'unassigned';
export interface DashboardProblem {
  reference: string; issue: string; urgency: string; responsible_party: string; next_action: string;
}
export function partnerKey(value: string | null): PartnerKey {
  const key = value?.toLowerCase().replace(/[^a-z]/g, '');
  const aliases: Record<string, PartnerKey> = {
    webshop: 'webshop', hongkong: 'hongkong', hongkongsupplier: 'hongkong',
    warehouse: 'warehouse', printing: 'printing', printshop: 'printing', dhl: 'dhl',
  };
  return aliases[key ?? ''] ?? 'unassigned';
}
// Orders are counted by the partner expected to provide their NEXT update.
// A problem is attributed to its responsible party, including PO/SKU problems with no accepted order.
export function supplyOverview(orders: OrderOverview[], problems: DashboardProblem[]) {
  const partners: {key: PartnerKey; label: string}[] = [...PARTNERS];
  if (orders.some(order => partnerKey(order.responsible_partner) === 'unassigned')
    || problems.some(problem => partnerKey(problem.responsible_party) === 'unassigned')) {
    partners.push({ key:'unassigned', label:'Operations / unassigned' });
  }
  return partners.map(partner => ({ ...partner,
    orders: orders.filter(order => partnerKey(order.responsible_partner) === partner.key).length,
    problems: problems.filter(problem => partnerKey(problem.responsible_party) === partner.key).length,
  }));
}
export function orderMatchesPartner(order: OrderOverview, partner: string) {
  return partner === 'all' || partnerKey(order.responsible_partner) === partner;
}
export function problemMatchesPartner(problem: DashboardProblem, partner: string) {
  return partner === 'all' || partnerKey(problem.responsible_party) === partner;
}
export function operationalSummary(orders: OrderOverview[], events: ControlTowerEvent[], now: Date) {
  const timing = orders.map(order => deliveryTiming(order, events, now));
  return { open:orders.length, atRisk:timing.filter(item => item.health === 'At risk').length,
    overdue:timing.filter(item => item.health === 'Overdue').length };
}
// Keep weekly reporting independent of the live operational refresh.
export async function loadDashboardKpis(role: Role, requester: typeof api = api): Promise<{report:Report|null;unavailable:boolean}> {
  if (role !== 'supervisor') return {report:null,unavailable:false};
  try { return {report:await loadManagement(role,requester),unavailable:false}; }
  catch { return {report:null,unavailable:true}; }
}
export async function loadDashboard(requester: typeof api = api) {
  const [orders, feed] = await Promise.all([loadOrders(requester),loadEventFeed(requester)]);
  return {orders,feed};
}
