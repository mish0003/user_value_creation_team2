import { describe, it, expect } from 'vitest';
import { formatOrderNumber, isValidOrderNumber, nextOrderNumber } from '../src/lib/orderNumber.js';

// Business rule: an order number looks like ORD-2026-000123 (contracts.md, section 1)
describe('isValidOrderNumber', () => {
  it('accepts an order number in the contract format', () => {
    expect(isValidOrderNumber('ORD-2026-000123')).toBe(true);
  });

  it('rejects text that is not an order number', () => {
    expect(isValidOrderNumber('hello')).toBe(false);
    expect(isValidOrderNumber('')).toBe(false);
  });

  it('rejects a short year or a short sequence number', () => {
    expect(isValidOrderNumber('ORD-26-000123')).toBe(false);
    expect(isValidOrderNumber('ORD-2026-123')).toBe(false);
  });

  it('rejects lower case and extra characters', () => {
    expect(isValidOrderNumber('ord-2026-000123')).toBe(false);
    expect(isValidOrderNumber('ORD-2026-000123x')).toBe(false);
  });
});

// The web shop creates the order numbers, so it must always build valid ones
describe('formatOrderNumber', () => {
  it('pads the sequence number to 6 digits', () => {
    expect(formatOrderNumber(2026, 123)).toBe('ORD-2026-000123');
    expect(formatOrderNumber(2026, 1)).toBe('ORD-2026-000001');
  });

  it('builds a number that passes the order number rule', () => {
    expect(isValidOrderNumber(formatOrderNumber(2026, 999999))).toBe(true);
  });

  it('refuses a sequence number that does not fit in 6 digits', () => {
    expect(() => formatOrderNumber(2026, 0)).toThrow(RangeError);
    expect(() => formatOrderNumber(2026, 1000000)).toThrow(RangeError);
  });

  it('refuses a year that does not have 4 digits', () => {
    expect(() => formatOrderNumber(26, 123)).toThrow(RangeError);
  });
});

// Business rule: a new order gets the next sequence number of the year (T16)
describe('nextOrderNumber', () => {
  it('counts on from the highest order number of the year', () => {
    expect(nextOrderNumber('ORD-2026-000103', 2026)).toBe('ORD-2026-000104');
  });

  it('starts at 000001 when the year has no orders yet', () => {
    expect(nextOrderNumber(null, 2027)).toBe('ORD-2027-000001');
  });

  it('rejects an order number from another year or in a wrong format', () => {
    expect(() => nextOrderNumber('ORD-2025-000009', 2026)).toThrow(RangeError);
    expect(() => nextOrderNumber('hello', 2026)).toThrow(RangeError);
  });

  it('rejects a year that is full', () => {
    expect(() => nextOrderNumber('ORD-2026-999999', 2026)).toThrow(RangeError);
  });
});
