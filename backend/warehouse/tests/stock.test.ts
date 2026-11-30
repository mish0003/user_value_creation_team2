import { describe, it, expect } from 'vitest';
import { calculateAvailableQuantity, calculateQuantityOwned, calculateShortfall, findShortages, isBelowReorderPoint } from '../src/lib/stock.js';

// Business rule: available to promise = quantity on hand − quantity reserved (warehouse ERD)
describe('calculateAvailableQuantity', () => {
  it('subtracts the reserved quantity from the quantity on hand', () => {
    expect(calculateAvailableQuantity(40, 8)).toBe(32);
  });

  it('returns everything on hand when nothing is reserved', () => {
    expect(calculateAvailableQuantity(40, 0)).toBe(40);
  });

  it('returns 0 when all stock on hand is reserved', () => {
    expect(calculateAvailableQuantity(5, 5)).toBe(0);
  });

  it('never returns less than 0', () => {
    expect(calculateAvailableQuantity(3, 5)).toBe(0);
  });
});

// Business rule: quantity owned = Middelburg + in transit + Hong Kong (WH-02, US-WH-03)
describe('calculateQuantityOwned', () => {
  it('adds the three locations together', () => {
    expect(calculateQuantityOwned(40, 50, 200)).toBe(290);
  });

  it('is the stock on hand when nothing is on its way', () => {
    expect(calculateQuantityOwned(25, 0, 0)).toBe(25);
  });

  it('counts stock that is only at the supplier', () => {
    expect(calculateQuantityOwned(0, 0, 150)).toBe(150);
  });
});

// Business rule: shortfall = requested − available, never below 0 (WH-03, US-WH-04)
describe('calculateShortfall', () => {
  it('is 0 when there is more than enough stock', () => {
    expect(calculateShortfall(5, 38)).toBe(0);
  });

  it('is 0 when the stock is exactly enough', () => {
    expect(calculateShortfall(38, 38)).toBe(0);
  });

  it('is the missing quantity when there is not enough stock', () => {
    expect(calculateShortfall(40, 38)).toBe(2);
  });

  it('is the whole request when nothing is available', () => {
    expect(calculateShortfall(3, 0)).toBe(3);
  });
});

// Business rule: re-order when the available stock is below the re-order point (WH-06)
describe('isBelowReorderPoint', () => {
  it('is true below the re-order point', () => {
    expect(isBelowReorderPoint(8, 15)).toBe(true);
  });

  it('is false exactly at the re-order point', () => {
    expect(isBelowReorderPoint(15, 15)).toBe(false);
  });
});

// Business rule: no split orders – every SKU in the order needs enough available stock
describe('findShortages', () => {
  const available = new Map([['SKU02LW', 6], ['SKU01MW', 25]]);

  it('returns no shortages when every line fits', () => {
    expect(findShortages([{ sku: 'SKU02LW', quantity: 6 }, { sku: 'SKU01MW', quantity: 1 }], available)).toEqual([]);
  });

  it('reports the SKU that is short, with requested and available', () => {
    expect(findShortages([{ sku: 'SKU02LW', quantity: 7 }, { sku: 'SKU01MW', quantity: 1 }], available)).toEqual([
      { sku: 'SKU02LW', requested: 7, available: 6 },
    ]);
  });

  it('adds lines with the same SKU together before comparing', () => {
    // 5 + 2 = 7 mugs, but only 6 are available, even though each line alone would fit
    expect(findShortages([{ sku: 'SKU02LW', quantity: 5 }, { sku: 'SKU02LW', quantity: 2 }], available)).toEqual([
      { sku: 'SKU02LW', requested: 7, available: 6 },
    ]);
  });

  it('treats an unknown SKU as 0 available', () => {
    expect(findShortages([{ sku: 'SKU99XX', quantity: 1 }], available)).toEqual([
      { sku: 'SKU99XX', requested: 1, available: 0 },
    ]);
  });
});
