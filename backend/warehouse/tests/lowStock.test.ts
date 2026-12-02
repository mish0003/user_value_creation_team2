import { describe, it, expect } from 'vitest';
import { decideLowStockAction, lowStockMessage } from '../src/lib/lowStock.js';

// Business rule (WH-05, US-WH-07): one low-stock message per drop below the reorder point
describe('decideLowStockAction', () => {
  it('opens an alert when the stock drops below the reorder point and there is no alert yet', () => {
    expect(decideLowStockAction(19, 20, false)).toBe('open_alert');
  });

  it('does nothing when the drop was already reported (not after every order)', () => {
    expect(decideLowStockAction(15, 20, true)).toBe('none');
  });

  it('resolves the alert when the stock is back at the reorder point', () => {
    expect(decideLowStockAction(20, 20, true)).toBe('resolve_alert');
  });

  it('does nothing at or above the reorder point without an alert', () => {
    expect(decideLowStockAction(38, 20, false)).toBe('none');
    expect(decideLowStockAction(20, 20, false)).toBe('none');
  });

  it('opens an alert again for a new drop after the old one was resolved', () => {
    expect(decideLowStockAction(5, 20, false)).toBe('open_alert');
  });
});

describe('lowStockMessage', () => {
  it('names the SKU, the available stock and the reorder point', () => {
    expect(lowStockMessage('SKU02LW', 19, 20)).toBe('Available stock of SKU02LW (19) is below its reorder point (20)');
  });
});
