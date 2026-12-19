import { describe, expect, it } from 'vitest';
import { findShortfalls, numberLines, totalQuantityBySku } from '../src/lib/orderRules.js';

describe('numberLines (US-WS-04)', () => {
  it('numbers the lines from 1 in the order they were added', () => {
    expect(numberLines([{ sku: 'A', quantity: 2 }, { sku: 'B', quantity: 1 }])).toEqual([
      { sku: 'A', quantity: 2, line_number: 1 },
      { sku: 'B', quantity: 1, line_number: 2 },
    ]);
  });
});

describe('findShortfalls (US-WS-08)', () => {
  const available = new Map([['A', 10], ['B', 3]]);

  it('is empty when every product has enough stock', () => {
    expect(findShortfalls([{ sku: 'A', quantity: 10 }, { sku: 'B', quantity: 3 }], available)).toEqual([]);
  });

  it('adds up lines of the same product before comparing with the stock', () => {
    expect(totalQuantityBySku([{ sku: 'B', quantity: 2 }, { sku: 'A', quantity: 1 }, { sku: 'B', quantity: 2 }])).toEqual(new Map([['B', 4], ['A', 1]]));
    expect(findShortfalls([{ sku: 'B', quantity: 2 }, { sku: 'B', quantity: 2 }], available)).toEqual([{ sku: 'B', requested: 4, available: 3 }]);
  });

  it('treats an unknown product as 0 available', () => {
    expect(findShortfalls([{ sku: 'X', quantity: 1 }], available)).toEqual([{ sku: 'X', requested: 1, available: 0 }]);
  });
});
