import { describe, expect, it } from 'vitest';
import { shortLinesOf, withShortShipment } from './shortShipments';
import { buildStockAlerts } from './stockAlerts';
import type { ControlTowerEvent } from './alerts';

// US-HK-11: Hong Kong dispatched fewer units than ordered
function event(message_type: string, source: string, sent_at: string, data: Record<string, unknown>): ControlTowerEvent {
  return { meta: { message_type, source, sent_at }, data };
}

const shortDispatch = event('po_dispatched', 'hongkong', '2026-12-03T09:00:00Z', {
  po_number: 'PO-2026-000045',
  lines: [
    { line_number: 1, sku: 'SKU02LW', quantity: 200 },
    { line_number: 2, sku: 'SKU01SB', quantity: 60, ordered_quantity: 100 },
  ],
  dispatched_at: '2026-12-03T09:00:00Z',
  eta: '2026-12-18T00:00:00Z',
});

describe('shortLinesOf', () => {
  it('finds the lines that carry a higher ordered_quantity', () => {
    expect(shortLinesOf(shortDispatch)).toEqual([{ sku: 'SKU01SB', shipped: 60, ordered: 100 }]);
  });

  it('finds nothing in a full dispatch or without a dispatch', () => {
    const full = event('po_dispatched', 'hongkong', '2026-12-03T09:00:00Z', { po_number: 'PO-2026-000046', lines: [{ line_number: 1, sku: 'SKU03MP', quantity: 150 }] });
    expect(shortLinesOf(full)).toEqual([]);
    expect(shortLinesOf(undefined)).toEqual([]);
  });
});

describe('withShortShipment', () => {
  it('adds the shortfall of the SKU to the issue', () => {
    expect(withShortShipment('Low stock: 5 available, reorder point 20', shortDispatch, 'SKU01SB'))
      .toBe('Low stock: 5 available, reorder point 20. PO-2026-000045 was shipped short: 60 of 100 SKU01SB, reorder the missing 40');
  });

  it('keeps the issue for a SKU that was shipped in full', () => {
    expect(withShortShipment('Low stock: 5 available, reorder point 20', shortDispatch, 'SKU02LW')).toBe('Low stock: 5 available, reorder point 20');
  });
});

describe('low-stock alert when the replenishment is shipped short', () => {
  const lowStock = event('low_stock', 'warehouse', '2026-12-01T09:00:00Z', { sku: 'SKU01SB', available_quantity: 5, reorder_point: 20 });

  it('says the incoming purchase order was shipped short and how many units to reorder', () => {
    const [alert] = buildStockAlerts([lowStock, shortDispatch]);
    expect(alert.issue).toBe('Low stock: 5 available, reorder point 20. PO-2026-000045 was shipped short: 60 of 100 SKU01SB, reorder the missing 40');
    expect(alert.incoming_po_number).toBe('PO-2026-000045');
  });

  it('closes with the goods receipt, like every low-stock alert (US-CT-03)', () => {
    const receipt = event('goods_received', 'warehouse', '2026-12-18T10:00:00Z', { po_number: 'PO-2026-000045', lines: [{ line_number: 2, sku: 'SKU01SB', quantity: 60 }] });
    expect(buildStockAlerts([lowStock, shortDispatch, receipt])).toEqual([]);
  });
});
