import { describe, expect, it, vi } from 'vitest';
import {
  buildFailedDeliveryAlerts,
  formatEventDetails,
  getEventReference,
  getEventOrderNumbers,
  loadEvents,
} from './alerts';
import type { OrderOverview } from './orders';

const baseOrder: OrderOverview = {
  order_number: 'ORD-2026-000101',
  customer_type: 'B2C',
  status: 'in_transit',
  open_exceptions: ['failed_delivery'],
  promised_delivery_date: '2026-12-04',
  last_update_at: '2026-11-29T12:00:00Z',
  responsible_partner: 'dhl',
};

const failedEvent = {
  meta: { message_type: 'delivery_failed', source: 'dhl', sent_at: '2026-11-29T12:00:00Z' },
  data: {
    order_number: 'ORD-2026-000101',
    shipment_id: 'SHP-000301',
    reason: 'incorrect_address',
    next_attempt_date: '2026-12-01',
  },
};

describe('failed delivery alerts and activity log', () => {
  it('builds an alert from an order with failed_delivery and the DHL event', () => {
    const alerts = buildFailedDeliveryAlerts([baseOrder], [failedEvent]);

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toEqual({
      order_number: 'ORD-2026-000101',
      customer_type: 'B2C',
      shipment_id: 'SHP-000301',
      reason: 'incorrect_address',
      next_attempt_date: '2026-12-01',
      responsible_partner: 'DHL',
      next_action: 'Contact customer to fix address before 2026-12-01',
    });
  });

  it('ignores orders where failed_delivery is already closed', () => {
    const delivered = { ...baseOrder, status: 'delivered', open_exceptions: [] };
    expect(buildFailedDeliveryAlerts([delivered], [failedEvent])).toEqual([]);
  });

  it('lists B2B alerts before B2C alerts', () => {
    const b2bOrder: OrderOverview = {
      ...baseOrder,
      order_number: 'ORD-2026-000102',
      customer_type: 'B2B',
    };
    const alerts = buildFailedDeliveryAlerts([baseOrder, b2bOrder], [failedEvent]);
    expect(alerts.map((a) => a.order_number)).toEqual(['ORD-2026-000102', 'ORD-2026-000101']);
  });

  it('formats event reference and details for the activity log', () => {
    expect(getEventReference(failedEvent)).toBe('ORD-2026-000101');
    expect(formatEventDetails(failedEvent)).toBe('SHP-000301, Incorrect address, next: 2026-12-01');
  });

  it('formats the warehouse stock events for the activity log (US-CT-03)', () => {
    const lowStock = {
      meta: { message_type: 'low_stock', source: 'warehouse', sent_at: '2026-12-02T10:00:00Z' },
      data: { sku: 'SKU03MP', available_quantity: 8, reorder_point: 15, reorder_quantity: 50 },
    };
    const goodsReceived = {
      meta: { message_type: 'goods_received', source: 'warehouse', sent_at: '2026-12-18T10:30:00Z' },
      data: { po_number: 'PO-2026-000046', lines: [{ line_number: 1, sku: 'SKU03MP', quantity: 150 }], received_at: '2026-12-18T10:30:00Z' },
    };
    expect(getEventReference(lowStock)).toBe('SKU03MP');
    expect(formatEventDetails(lowStock)).toBe('8 available, reorder point 15');
    expect(getEventReference(goodsReceived)).toBe('PO-2026-000046');
    expect(formatEventDetails(goodsReceived)).toBe('SKU03MP × 150');
  });

  it('formats low_stock_resolved for the activity log', () => {
    const resolved = {
      meta: { message_type: 'low_stock_resolved', source: 'warehouse', sent_at: '2026-12-08T10:00:00Z' },
      data: { sku: 'SKU03MP', available_quantity: 20, reorder_point: 15 },
    };
    expect(getEventReference(resolved)).toBe('SKU03MP');
    expect(formatEventDetails(resolved)).toBe('back to 20 available, reorder point 15');
  });

  // US-CT-33: every feed message that concerns an order links to that order
  describe('which orders a feed message links to (US-CT-33)', () => {
    const message = (type: string, data: Record<string, unknown>) => ({ meta: { message_type: type, source: 'printing', sent_at: '2026-12-05T10:00:00Z' }, data });

    it('links a message with one order to that order', () => {
      expect(getEventOrderNumbers(failedEvent)).toEqual(['ORD-2026-000101']);
    });

    it('links a print breakdown to every affected order', () => {
      const breakdown = message('print_breakdown', { affected_order_numbers: ['ORD-2026-000101', 'ORD-2026-000104'], expected_repair_at: '2026-12-05T13:00:00Z' });
      expect(getEventOrderNumbers(breakdown)).toEqual(['ORD-2026-000101', 'ORD-2026-000104']);
    });

    it('links each affected order only once, also when a message lists it twice', () => {
      const breakdown = message('print_breakdown', { affected_order_numbers: ['ORD-2026-000101', 'ORD-2026-000101', 'ORD-2026-000104'] });
      expect(getEventOrderNumbers(breakdown)).toEqual(['ORD-2026-000101', 'ORD-2026-000104']);
    });

    it('gives no order link for messages without an order; they show their own reference', () => {
      const dispatch = message('po_dispatched', { po_number: 'PO-2026-000046' });
      const rejected = message('rejected_demand', { customer_type: 'B2B', lines: [{ sku: 'SKU02LW', requested: 5, available: 3 }, { sku: 'SKU02LW', requested: 1, available: 0 }] });
      expect(getEventOrderNumbers(dispatch)).toEqual([]);
      expect(getEventReference(dispatch)).toBe('PO-2026-000046');
      expect(getEventOrderNumbers(rejected)).toEqual([]);
      expect(getEventReference(rejected)).toBe('SKU02LW');
    });
  });

  it('returns an empty list if loading events fails', async () => {
    const requester = vi.fn().mockRejectedValue(new Error('502 Bad Gateway'));
    expect(await loadEvents(requester)).toEqual([]);
  });
});
