import { describe, expect, it } from 'vitest';
import { applyEvent, type OrderState } from '../src/lib/projection.js';
import { parseEvent } from '../src/lib/eventSchemas.js';
import { example } from './helpers/events.js';

const ORDER = 'ORD-2026-000123';

function event(type: string, sentAt = '2026-11-28T10:00:00Z') {
  return parseEvent(example(type, sentAt));
}

function order(overrides: Partial<OrderState> = {}): OrderState {
  return {
    orderNumber: ORDER, customerType: 'B2C', status: 'received_reserved', openExceptions: '[]',
    promisedDeliveryDate: '2026-12-04', lastUpdateAt: new Date('2026-11-28T09:00:00Z'), responsiblePartner: 'warehouse',
    ...overrides,
  };
}

describe('applyEvent', () => {
  it('creates the order from order_created', () => {
    expect(applyEvent(null, event('order_created'), ORDER)).toEqual({
      orderNumber: ORDER, customerType: 'B2C', status: 'received_reserved', openExceptions: '[]',
      promisedDeliveryDate: '2026-12-04', lastUpdateAt: new Date('2026-11-28T10:00:00Z'), responsiblePartner: 'warehouse',
    });
  });

  it('does not create an order from any other event', () => {
    expect(applyEvent(null, event('sent_to_print'), ORDER)).toBeNull();
    expect(applyEvent(null, event('delivery_failed'), ORDER)).toBeNull();
  });

  it.each([
    ['sent_to_print', 'sent_to_print', 'printing'],
    ['printed', 'printed_ready', 'dhl'],
    ['picked_up', 'picked_up', 'dhl'],
    ['in_transit', 'in_transit', 'dhl'],
    ['delivered', 'delivered', null],
  ])('%s sets status %s and responsible partner %s', (type, status, partner) => {
    const next = applyEvent(order(), event(type), ORDER);
    expect(next?.status).toBe(status);
    expect(next?.responsiblePartner).toBe(partner);
  });

  it('never moves the status back', () => {
    const next = applyEvent(order({ status: 'in_transit', responsiblePartner: 'dhl' }), event('sent_to_print'), ORDER);
    expect(next?.status).toBe('in_transit');
    expect(next?.responsiblePartner).toBe('dhl');
  });

  it('does not reset the status for a second order_created', () => {
    const next = applyEvent(order({ status: 'printed_ready', responsiblePartner: 'dhl' }), event('order_created'), ORDER);
    expect(next?.status).toBe('printed_ready');
  });

  it('opens failed_delivery and closes it again on in_transit', () => {
    const failed = applyEvent(order({ status: 'in_transit' }), event('delivery_failed'), ORDER)!;
    expect(JSON.parse(failed.openExceptions)).toEqual(['failed_delivery']);
    expect(failed.status).toBe('in_transit');

    const retried = applyEvent(failed, event('in_transit', '2026-11-28T11:00:00Z'), ORDER)!;
    expect(JSON.parse(retried.openExceptions)).toEqual([]);
  });

  it('closes failed_delivery on delivered', () => {
    const next = applyEvent(order({ openExceptions: '["failed_delivery"]' }), event('delivered'), ORDER)!;
    expect(JSON.parse(next.openExceptions)).toEqual([]);
  });

  it('opens and closes print_breakdown without duplicates', () => {
    const broken = applyEvent(order({ openExceptions: '["print_breakdown"]' }), event('print_breakdown'), ORDER)!;
    expect(JSON.parse(broken.openExceptions)).toEqual(['print_breakdown']);
    const repaired = applyEvent(broken, event('print_repaired'), ORDER)!;
    expect(JSON.parse(repaired.openExceptions)).toEqual([]);
  });

  it('keeps other exceptions open', () => {
    const next = applyEvent(order({ openExceptions: '["print_breakdown"]' }), event('delivery_failed'), ORDER)!;
    expect(JSON.parse(next.openExceptions)).toEqual(['print_breakdown', 'failed_delivery']);
  });

  it('feed-only events only update last_update_at', () => {
    const next = applyEvent(order(), event('print_started', '2026-11-28T12:00:00Z'), ORDER)!;
    expect(next).toEqual(order({ lastUpdateAt: new Date('2026-11-28T12:00:00Z') }));
  });

  it('does not move last_update_at back for a late event', () => {
    const next = applyEvent(order({ lastUpdateAt: new Date('2026-11-28T15:00:00Z') }), event('print_started', '2026-11-28T12:00:00Z'), ORDER)!;
    expect(next.lastUpdateAt).toEqual(new Date('2026-11-28T15:00:00Z'));
  });

  it('ignores rejected_demand, po_dispatched, low_stock, low_stock_resolved and goods_received', () => {
    expect(applyEvent(order(), event('rejected_demand'), ORDER)).toBeNull();
    expect(applyEvent(order(), event('po_dispatched'), ORDER)).toBeNull();
    expect(applyEvent(order(), event('low_stock'), ORDER)).toBeNull();
    expect(applyEvent(order(), event('low_stock_resolved'), ORDER)).toBeNull();
    expect(applyEvent(order(), event('goods_received'), ORDER)).toBeNull();
  });

  it('ignores non-customer DHL legs so customer order status is not changed early', () => {
    const blanksDelivered = event('delivered');
    blanksDelivered.data.leg = 'warehouse_to_printing';
    expect(applyEvent(order({ status: 'sent_to_print' }), blanksDelivered, ORDER)).toBeNull();

    const hkDelivered = event('delivered');
    hkDelivered.data.leg = 'hk_to_warehouse';
    expect(applyEvent(order({ status: 'received_reserved' }), hkDelivered, ORDER)).toBeNull();
  });
});

// US-CT-23: a changed promised date must reach the web shop, so a failed delivery moves it in the control tower
describe('applyEvent: a failed delivery moves the promised date', () => {
  function failedDelivery(nextAttemptDate: string, sentAt = '2026-11-28T10:00:00Z') {
    const raw = example('delivery_failed', sentAt);
    raw.data.next_attempt_date = nextAttemptDate;
    return parseEvent(raw);
  }

  it('to the next delivery attempt when that is later than the promise', () => {
    const next = applyEvent(order({ status: 'in_transit' }), failedDelivery('2026-12-08'), ORDER)!;
    expect(next.promisedDeliveryDate).toBe('2026-12-08');
  });

  it('not when the next attempt is still before the promise', () => {
    const next = applyEvent(order({ status: 'in_transit' }), failedDelivery('2026-12-02'), ORDER)!;
    expect(next.promisedDeliveryDate).toBe('2026-12-04');
  });

  it('not when the order is already delivered', () => {
    const next = applyEvent(order({ status: 'delivered', responsiblePartner: null }), failedDelivery('2026-12-08'), ORDER)!;
    expect(next.promisedDeliveryDate).toBe('2026-12-04');
  });

  it('and a resent order_created does not move it back', () => {
    const next = applyEvent(order({ status: 'in_transit', promisedDeliveryDate: '2026-12-08' }), event('order_created'), ORDER)!;
    expect(next.promisedDeliveryDate).toBe('2026-12-08');
  });
});
