import { describe, it, expect } from 'vitest';
import { isValidOrderNumber } from '../src/lib/orderNumber.js';

// Business rule: an order number looks like ORD-2026-000123 (contracts.md, section 1)
describe('isValidOrderNumber', () => {
  it('accepts an order number in the contract format', () => {
    expect(isValidOrderNumber('ORD-2026-000123')).toBe(true);
  });

  it('rejects text that is not an order number', () => {
    expect(isValidOrderNumber('hello')).toBe(false);
  });

  it('rejects a short year or a short sequence number', () => {
    expect(isValidOrderNumber('ORD-26-000123')).toBe(false);
    expect(isValidOrderNumber('ORD-2026-123')).toBe(false);
  });

  it('rejects lower case and extra characters', () => {
    expect(isValidOrderNumber('ord-2026-000123')).toBe(false);
    expect(isValidOrderNumber('ORD-2026-000123x')).toBe(false);
  });

  it('rejects an empty text', () => {
    expect(isValidOrderNumber('')).toBe(false);
  });
});
