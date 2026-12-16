import { describe, expect, it } from 'vitest';
import { calculateEta, etaAsTimestamp, formatAsnNumber } from '../src/lib/dispatch.js';

describe('calculateEta (dispatch date + lead time)', () => {
  it('adds the lead time days to the dispatch date', () => {
    expect(calculateEta(new Date('2026-11-23T09:00:00Z'), 15)).toBe('2026-12-08');
  });

  it('works across a year boundary and ignores the time of day', () => {
    expect(calculateEta(new Date('2026-12-20T23:59:00Z'), 15)).toBe('2027-01-04');
  });

  it('rejects 0, a negative or a broken number of days', () => {
    expect(() => calculateEta(new Date(), 0)).toThrow();
    expect(() => calculateEta(new Date(), -1)).toThrow();
    expect(() => calculateEta(new Date(), 1.5)).toThrow();
  });
});

describe('formatAsnNumber', () => {
  it('uses the sequence number of the purchase order', () => {
    expect(formatAsnNumber('PO-2026-000045')).toBe('ASN-000045');
  });
});

describe('etaAsTimestamp', () => {
  it('sends the ETA date as midnight UTC, as the control tower expects', () => {
    expect(etaAsTimestamp('2026-12-08')).toBe('2026-12-08T00:00:00Z');
  });
});
