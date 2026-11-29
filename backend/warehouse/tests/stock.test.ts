import { describe, it, expect } from 'vitest';
import { calculateAvailableQuantity } from '../src/lib/stock.js';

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
