import { describe, it, expect } from 'vitest';
import { isQuantityMismatch, quantityMismatchMessage, receiptSources } from '../src/lib/goodsReceipt.js';
import { isValidPoNumber, nextPoNumber } from '../src/lib/poNumber.js';

// Business rule (WH-08, US-WH-09): received stock comes off "in transit" first, then "Hong Kong", never below 0
describe('receiptSources', () => {
  it('takes everything from in transit when that is enough', () => {
    expect(receiptSources(300, 300, 200)).toEqual({ fromInTransit: 300, fromHongKong: 0 });
  });

  it('takes the rest from Hong Kong when the shipment was not marked in transit', () => {
    expect(receiptSources(150, 0, 150)).toEqual({ fromInTransit: 0, fromHongKong: 150 });
  });

  it('splits over in transit and Hong Kong', () => {
    expect(receiptSources(250, 200, 100)).toEqual({ fromInTransit: 200, fromHongKong: 50 });
  });

  it('never takes more than a location has (more arrived than expected)', () => {
    expect(receiptSources(120, 0, 100)).toEqual({ fromInTransit: 0, fromHongKong: 100 });
  });

  it('takes nothing when nothing arrived', () => {
    expect(receiptSources(0, 300, 200)).toEqual({ fromInTransit: 0, fromHongKong: 0 });
  });
});

// Business rule (warehouse ERD): received ≠ ordered raises a QUANTITY_MISMATCH alert
describe('isQuantityMismatch', () => {
  it('is false when exactly the ordered quantity arrived', () => {
    expect(isQuantityMismatch(150, 150)).toBe(false);
  });

  it('is true when less arrived', () => {
    expect(isQuantityMismatch(150, 140)).toBe(true);
  });

  it('is true when more arrived', () => {
    expect(isQuantityMismatch(150, 160)).toBe(true);
  });
});

describe('quantityMismatchMessage', () => {
  it('names the purchase order, the SKU and both quantities', () => {
    expect(quantityMismatchMessage('PO-2026-000046', 'SKU03MP', 150, 140))
      .toBe('PO-2026-000046: received 140 of SKU03MP, but 150 were ordered');
  });
});

// Business rule (contracts.md, section 1): PO-2026-000045
describe('isValidPoNumber', () => {
  it('accepts PO + year + 6-digit number', () => {
    expect(isValidPoNumber('PO-2026-000045')).toBe(true);
  });

  it('rejects other formats', () => {
    expect(isValidPoNumber('PO-2026-45')).toBe(false);
    expect(isValidPoNumber('ORD-2026-000045')).toBe(false);
    expect(isValidPoNumber('po-2026-000045')).toBe(false);
  });
});

// S3-12: a purchase order made by hand gets the next number of the year
describe('nextPoNumber', () => {
  it('is one higher than the last purchase order of the year', () => {
    expect(nextPoNumber(2026, 'PO-2026-000046')).toBe('PO-2026-000047');
    expect(nextPoNumber(2026, 'PO-2026-000999')).toBe('PO-2026-001000');
  });

  it('starts at 000001 in a year without purchase orders', () => {
    expect(nextPoNumber(2027, null)).toBe('PO-2027-000001');
    expect(nextPoNumber(2027, 'PO-2026-000046')).toBe('PO-2027-000001');
  });
});
