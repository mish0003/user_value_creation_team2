import { afterEach, describe, expect, it, vi } from 'vitest';
import { calculateEta, DEFAULT_TRANSIT_DAYS, etaAsTimestamp, formatAsnNumber, getTransitDays } from '../src/lib/dispatch.js';

afterEach(() => { vi.unstubAllEnvs(); });

describe('calculateEta (dispatch date + transit days)', () => {
  it('adds the transit days to the dispatch date', () => {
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

describe('getTransitDays', () => {
  it('uses TRANSIT_DAYS when it is a whole number above 0', () => {
    vi.stubEnv('TRANSIT_DAYS', '20');
    expect(getTransitDays()).toBe(20);
  });

  it('falls back to 15 days when TRANSIT_DAYS is missing or wrong', () => {
    vi.stubEnv('TRANSIT_DAYS', 'soon');
    expect(getTransitDays()).toBe(DEFAULT_TRANSIT_DAYS);
    vi.stubEnv('TRANSIT_DAYS', '');
    expect(getTransitDays()).toBe(15);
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
