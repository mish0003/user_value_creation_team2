import type { OrderOverview } from './orders';

// US-CT-31: find the status of any order within 30 seconds.
// The operator types the order number from the customer, in full or only its last digits (e.g. "101").

const MAX_RESULTS = 5;

// contracts.md, section 1: ORD-2026-000123
const FULL_ORDER_NUMBER = /^ORD-\d{4}-\d{6}$/;

// Upper case without spaces, so " ord-2026-000101 " finds ORD-2026-000101
export function normalizeQuery(query: string): string {
  return query.replace(/\s+/g, '').toUpperCase();
}

// The orders whose number contains what was typed, the exact match first, then the newest order numbers
export function findOrders(orders: OrderOverview[], query: string): OrderOverview[] {
  const wanted = normalizeQuery(query);
  if (wanted === '') return [];
  return orders
    .filter((order) => order.order_number.toUpperCase().includes(wanted))
    .sort((a, b) => {
      const exactA = a.order_number.toUpperCase() === wanted ? 0 : 1;
      const exactB = b.order_number.toUpperCase() === wanted ? 0 : 1;
      return exactA - exactB || b.order_number.localeCompare(a.order_number);
    })
    .slice(0, MAX_RESULTS);
}

// True when a complete order number was typed, e.g. ORD-2026-000101
export function isFullOrderNumber(query: string): boolean {
  return FULL_ORDER_NUMBER.test(normalizeQuery(query));
}

// The order Enter opens: a complete order number, or the only match. With several matches nothing opens.
// The dashboard list leaves out delivered orders, so a complete number opens even when it is not in the list:
// the order page asks the control tower for that order directly (GetOrderStatus, US-CT-19).
export function orderToOpen(orders: OrderOverview[], query: string): string | null {
  if (isFullOrderNumber(query)) return normalizeQuery(query);
  const matches = findOrders(orders, query);
  return matches.length === 1 ? matches[0].order_number : null;
}
