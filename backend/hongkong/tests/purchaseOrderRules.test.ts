import { describe, it, expect } from 'vitest';
import {
  calculatePlannedDispatchDate,
  findRepeatedLines,
  isValidPoNumber,
  isValidPurchaseOrderStatus,
} from '../src/lib/purchaseOrders.js';

describe('findRepeatedLines (BR1: line_number is unique within a purchase order)', () => {
  it('finds nothing when every line_number is different', () => {
    expect(findRepeatedLines([{ line_number: 1 }, { line_number: 2 }, { line_number: 3 }])).toEqual([]);
  });

  it('names every line that repeats an earlier line_number, not the first one', () => {
    expect(findRepeatedLines([{ line_number: 1 }, { line_number: 2 }, { line_number: 1 }, { line_number: 1 }])).toEqual([2, 3]);
  });

  it('finds nothing in an empty list', () => {
    expect(findRepeatedLines([])).toEqual([]);
  });
});

describe('calculatePlannedDispatchDate (BR2: date received + lead time)', () => {
  it('adds the default lead time of 21 days', () => {
    expect(calculatePlannedDispatchDate(new Date('2026-11-27T02:00:00Z'), 21)).toBe('2026-12-18');
  });

  it('works across a month and a year boundary', () => {
    expect(calculatePlannedDispatchDate(new Date('2026-12-20T10:00:00Z'), 14)).toBe('2027-01-03');
  });

  it('ignores the time of day', () => {
    expect(calculatePlannedDispatchDate(new Date('2026-11-27T23:59:59Z'), 1)).toBe('2026-11-28');
  });

  it('rejects a lead time of 0, a negative or a broken number', () => {
    const receivedAt = new Date('2026-11-27T02:00:00Z');
    expect(() => calculatePlannedDispatchDate(receivedAt, 0)).toThrow();
    expect(() => calculatePlannedDispatchDate(receivedAt, -3)).toThrow();
    expect(() => calculatePlannedDispatchDate(receivedAt, 2.5)).toThrow();
  });
});

describe('isValidPoNumber', () => {
  it('accepts a po_number from the contract', () => {
    expect(isValidPoNumber('PO-2026-000045')).toBe(true);
  });

  it('rejects the old replenishment id, wrong lengths and lowercase', () => {
    expect(isValidPoNumber('45')).toBe(false);
    expect(isValidPoNumber('PO-26-000045')).toBe(false);
    expect(isValidPoNumber('PO-2026-45')).toBe(false);
    expect(isValidPoNumber('po-2026-000045')).toBe(false);
    expect(isValidPoNumber('PO-2026-000045x')).toBe(false);
  });
});

describe('isValidPurchaseOrderStatus', () => {
  it('accepts the contract statuses', () => {
    expect(isValidPurchaseOrderStatus('received')).toBe(true);
    expect(isValidPurchaseOrderStatus('dispatched')).toBe(true);
  });

  it('rejects unknown statuses', () => {
    expect(isValidPurchaseOrderStatus('shipped')).toBe(false);
    expect(isValidPurchaseOrderStatus('')).toBe(false);
  });
});
