import { describe, it, expect } from 'vitest';
import { belowReservedMessage, canCorrectTo, correctionChange } from '../src/lib/stockCorrection.js';

// Business rule (WH-16, US-WH-15): a correction may not go below the stock that is reserved for orders
describe('canCorrectTo', () => {
  it('allows a correction above the reserved stock', () => {
    expect(canCorrectTo(8, 2)).toBe(true);
  });

  it('allows a correction to exactly the reserved stock (0 available)', () => {
    expect(canCorrectTo(2, 2)).toBe(true);
  });

  it('allows 0 when nothing is reserved (the shelf is empty)', () => {
    expect(canCorrectTo(0, 0)).toBe(true);
  });

  it('refuses a correction below the reserved stock', () => {
    expect(canCorrectTo(1, 2)).toBe(false);
  });
});

describe('correctionChange', () => {
  it('is negative when the stock goes down', () => {
    expect(correctionChange(30, 8)).toBe(-22);
  });

  it('is positive when the stock goes up', () => {
    expect(correctionChange(8, 20)).toBe(12);
  });

  it('is 0 when the quantity stays the same', () => {
    expect(correctionChange(25, 25)).toBe(0);
  });
});

describe('belowReservedMessage', () => {
  it('names the SKU, the corrected quantity and the reserved stock', () => {
    expect(belowReservedMessage('SKU02LW', 1, 2)).toBe('SKU02LW cannot be corrected to 1: 2 are reserved for orders');
  });
});
