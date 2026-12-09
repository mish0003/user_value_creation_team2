import { describe, expect, it } from 'vitest';
import { buildStockAlerts } from './stockAlerts';
import type { ControlTowerEvent } from './alerts';

function event(message_type: string, source: string, sent_at: string, data: Record<string, unknown>): ControlTowerEvent {
  return { meta: { message_type, source, sent_at }, data };
}

const lowStock = (sku: string, sent_at: string, available = 8) =>
  event('low_stock', 'warehouse', sent_at, { sku, available_quantity: available, reorder_point: 15, reorder_quantity: 50 });

const goodsReceived = (po_number: string, sku: string, sent_at: string) =>
  event('goods_received', 'warehouse', sent_at, {
    po_number, lines: [{ line_number: 1, sku, quantity: 150 }], received_at: sent_at,
  });

const lowStockResolved = (sku: string, sent_at: string) =>
  event('low_stock_resolved', 'warehouse', sent_at, { sku, available_quantity: 20, reorder_point: 15 });

const poDispatched = (po_number: string, sku: string, eta: string) =>
  event('po_dispatched', 'hongkong', '2026-12-03T09:00:00Z', {
    po_number, lines: [{ line_number: 1, sku, quantity: 150 }], dispatched_at: '2026-12-03T09:00:00Z', eta,
  });

describe('low-stock alerts (US-CT-03)', () => {
  it('low_stock opens an alert with a reorder task', () => {
    expect(buildStockAlerts([lowStock('SKU03MP', '2026-12-02T10:00:00Z')])).toEqual([{
      sku: 'SKU03MP',
      issue: 'Low stock: 8 available, reorder point 15',
      urgency: 'Medium',
      responsible_party: 'Warehouse',
      next_action: 'Reorder task: order 50 × SKU03MP from the Hong Kong supplier',
      opened_at: '2026-12-02T10:00:00Z',
      incoming_po_number: null,
    }]);
  });

  it('names only the SKU in the reorder task when low_stock has no reorder_quantity (Sprint 1 proposal)', () => {
    const event = lowStock('SKU02LW', '2026-12-02T10:00:00Z', 18);
    delete event.data.reorder_quantity;
    expect(buildStockAlerts([event])[0].next_action).toBe('Reorder task: order SKU02LW from the Hong Kong supplier');
  });

  it('a goods receipt with that SKU closes the alert', () => {
    const events = [lowStock('SKU03MP', '2026-12-02T10:00:00Z'), goodsReceived('PO-2026-000046', 'SKU03MP', '2026-12-18T10:30:00Z')];
    expect(buildStockAlerts(events)).toEqual([]);
  });

  it('low_stock_resolved for that SKU closes the alert (stock back without a goods receipt)', () => {
    const events = [lowStock('SKU03MP', '2026-12-02T10:00:00Z'), lowStockResolved('SKU03MP', '2026-12-02T11:00:00Z')];
    expect(buildStockAlerts(events)).toEqual([]);
  });

  it('low_stock_resolved for another SKU, or from before the low_stock, leaves the alert open', () => {
    const events = [
      lowStockResolved('SKU03MP', '2026-12-01T10:00:00Z'),
      lowStock('SKU03MP', '2026-12-02T10:00:00Z'),
      lowStockResolved('SKU02LW', '2026-12-02T11:00:00Z'),
    ];
    expect(buildStockAlerts(events).map((alert) => alert.sku)).toEqual(['SKU03MP']);
  });

  it('a new low_stock while still below shows the newest numbers (e.g. after a stock correction)', () => {
    const events = [lowStock('SKU03MP', '2026-12-02T10:00:00Z', 8), lowStock('SKU03MP', '2026-12-02T11:00:00Z', 2)];
    expect(buildStockAlerts(events).map((alert) => alert.issue)).toEqual(['Low stock: 2 available, reorder point 15']);
  });

  it('a goods receipt for another SKU leaves the alert open', () => {
    const events = [lowStock('SKU03MP', '2026-12-02T10:00:00Z'), goodsReceived('PO-2026-000044', 'SKU02LW', '2026-12-08T10:00:00Z')];
    expect(buildStockAlerts(events).map((alert) => alert.sku)).toEqual(['SKU03MP']);
  });

  it('a goods receipt from before the low_stock does not close it', () => {
    const events = [goodsReceived('PO-2026-000046', 'SKU03MP', '2026-12-01T10:00:00Z'), lowStock('SKU03MP', '2026-12-02T10:00:00Z')];
    expect(buildStockAlerts(events)).toHaveLength(1);
  });

  it('a new low_stock after the receipt opens the alert again, with the newest numbers', () => {
    const events = [
      lowStock('SKU03MP', '2026-12-02T10:00:00Z', 8),
      goodsReceived('PO-2026-000046', 'SKU03MP', '2026-12-18T10:30:00Z'),
      lowStock('SKU03MP', '2026-12-20T10:00:00Z', 3),
    ];
    const alerts = buildStockAlerts(events);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].issue).toBe('Low stock: 3 available, reorder point 15');
    expect(alerts[0].opened_at).toBe('2026-12-20T10:00:00Z');
  });

  it('a purchase order Hong Kong dispatched with that SKU changes the next action to the goods receipt', () => {
    const events = [lowStock('SKU03MP', '2026-12-02T10:00:00Z'), poDispatched('PO-2026-000046', 'SKU03MP', '2026-12-18T00:00:00Z')];
    const [alert] = buildStockAlerts(events);
    expect(alert.next_action).toBe('Register the goods receipt of PO-2026-000046 when it arrives (ETA 2026-12-18)');
    expect(alert.incoming_po_number).toBe('PO-2026-000046');
  });

  it('a dispatched purchase order that was already received is not on its way', () => {
    const events = [
      poDispatched('PO-2026-000044', 'SKU02LW', '2026-12-08T00:00:00Z'),
      goodsReceived('PO-2026-000044', 'SKU02LW', '2026-12-08T10:00:00Z'),
      lowStock('SKU02LW', '2026-12-10T10:00:00Z'),
    ];
    expect(buildStockAlerts(events)[0].incoming_po_number).toBeNull();
  });

  it('is High when nothing is available and lists the most urgent alert first', () => {
    const events = [lowStock('SKU03MP', '2026-12-02T10:00:00Z', 8), lowStock('SKU01SB', '2026-12-02T11:00:00Z', 0)];
    expect(buildStockAlerts(events).map((alert) => [alert.sku, alert.urgency])).toEqual([
      ['SKU01SB', 'High'],
      ['SKU03MP', 'Medium'],
    ]);
  });

  it('has no alerts without low_stock events', () => {
    expect(buildStockAlerts([poDispatched('PO-2026-000046', 'SKU03MP', '2026-12-18T00:00:00Z')])).toEqual([]);
  });
});
