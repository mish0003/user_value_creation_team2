import { describe, it, expect } from 'vitest';
import { canBeReturned, returnableQuantity, stockChangeForReturn, tooManyReturnedMessage } from '../src/lib/returns.js';

// Business rules (WH-11, US-WH-11): returned products are sellable or written off
describe('canBeReturned', () => {
  it('allows a line that was shipped (picked)', () => {
    expect(canBeReturned('picked')).toBe(true);
  });

  it('refuses a line that never left the warehouse', () => {
    expect(canBeReturned('reserved')).toBe(false);
    expect(canBeReturned('released')).toBe(false);
  });
});

describe('returnableQuantity', () => {
  it('is what was shipped minus what already came back', () => {
    expect(returnableQuantity(5, 0)).toBe(5);
    expect(returnableQuantity(5, 2)).toBe(3);
  });

  it('is 0 when everything came back, never below', () => {
    expect(returnableQuantity(5, 5)).toBe(0);
    expect(returnableQuantity(5, 6)).toBe(0);
  });
});

describe('stockChangeForReturn', () => {
  it('adds a sellable product back to the stock', () => {
    expect(stockChangeForReturn('SELLABLE', 2)).toBe(2);
  });

  it('adds nothing for a written-off product', () => {
    expect(stockChangeForReturn('WRITTEN_OFF', 2)).toBe(0);
  });
});

describe('tooManyReturnedMessage', () => {
  it('names the line, the SKU and how many can still come back', () => {
    expect(tooManyReturnedMessage('ORD-2026-000102', 1, 'SKU02LW', 3))
      .toBe('Line 1 of ORD-2026-000102 (SKU02LW): only 3 can still be returned');
  });
});
