import { describe, expect, it } from 'vitest';
import { numberLines, totalQuantityBySku } from '../src/lib/orderRules.js';

describe('numberLines (US-WS-04)', () => {
  it('numbers the lines from 1 in the order they were added', () => {
    expect(numberLines([{ sku: 'A', quantity: 2 }, { sku: 'B', quantity: 1 }])).toEqual([
      { sku: 'A', quantity: 2, line_number: 1 },
      { sku: 'B', quantity: 1, line_number: 2 },
    ]);
  });
});

describe('totalQuantityBySku', () => {
  it('adds up lines of the same product', () => {
    expect(totalQuantityBySku([{ sku: 'B', quantity: 2 }, { sku: 'A', quantity: 1 }, { sku: 'B', quantity: 2 }])).toEqual(new Map([['B', 4], ['A', 1]]));
  });
});
