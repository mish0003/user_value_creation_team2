import { describe, expect, it } from 'vitest';
import { findOrders, isFullOrderNumber, normalizeQuery, orderToOpen } from './orderSearch';
import type { OrderOverview } from './orders';

const order = (order_number: string, status = 'received'): OrderOverview => ({
  order_number, customer_type: 'B2C', status, open_exceptions: [], promised_delivery_date: '2026-12-10',
  last_update_at: '2026-12-04T09:00:00Z', responsible_partner: 'warehouse',
});

const orders = [order('ORD-2026-000101'), order('ORD-2026-000102', 'printed'), order('ORD-2026-001010'), order('ORD-2026-000200')];

describe('order search (US-CT-31)', () => {
  it('ignores spaces and upper/lower case', () => {
    expect(normalizeQuery(' ord-2026-000101 ')).toBe('ORD-2026-000101');
  });

  it('finds an order by its full number', () => {
    expect(findOrders(orders, 'ORD-2026-000102')).toEqual([order('ORD-2026-000102', 'printed')]);
  });

  it('finds orders by the last digits only, the exact match first', () => {
    expect(findOrders(orders, '101').map((o) => o.order_number)).toEqual(['ORD-2026-001010', 'ORD-2026-000101']);
    expect(findOrders(orders, 'ord-2026-000101').map((o) => o.order_number)).toEqual(['ORD-2026-000101']);
  });

  it('finds nothing for an empty search or an unknown number', () => {
    expect(findOrders(orders, '   ')).toEqual([]);
    expect(findOrders(orders, '999')).toEqual([]);
  });

  it('shows at most 5 results', () => {
    const many = Array.from({ length: 8 }, (_, i) => order(`ORD-2026-00030${i}`));

    expect(findOrders(many, '0003')).toHaveLength(5);
  });

  it('opens the exact match or the only match with Enter', () => {
    expect(orderToOpen(orders, 'ord-2026-000101')).toBe('ORD-2026-000101');
    expect(orderToOpen(orders, '200')).toBe('ORD-2026-000200');
  });

  it('opens nothing when several orders match', () => {
    expect(orderToOpen(orders, '10')).toBeNull();
  });

  it('opens a complete order number that is not in the list (a delivered order)', () => {
    expect(isFullOrderNumber('ord-2026-000103')).toBe(true);
    expect(orderToOpen(orders, 'ord-2026-000103')).toBe('ORD-2026-000103');
  });

  it('does not open an incomplete number that matches nothing', () => {
    expect(isFullOrderNumber('103')).toBe(false);
    expect(orderToOpen(orders, '103')).toBeNull();
  });
});
