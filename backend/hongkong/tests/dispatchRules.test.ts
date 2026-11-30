import { describe, it, expect } from 'vitest';
import { formatAsnNumber, isEtaAllowed, isValidIsoDate, toIsoDate } from '../src/lib/dispatch.js';

const now = new Date('2026-11-28T11:00:00Z');

describe('isEtaAllowed (BR4: the ETA is not before today)', () => {
  it('accepts today and later dates', () => {
    expect(isEtaAllowed('2026-11-28', now)).toBe(true);
    expect(isEtaAllowed('2026-12-12', now)).toBe(true);
  });

  it('rejects a date before today', () => {
    expect(isEtaAllowed('2026-11-27', now)).toBe(false);
  });

  it('rejects text that is not a real date', () => {
    expect(isEtaAllowed('2026-13-01', now)).toBe(false);
    expect(isEtaAllowed('2026-02-30', now)).toBe(false);
    expect(isEtaAllowed('12-12-2026', now)).toBe(false);
    expect(isEtaAllowed('', now)).toBe(false);
  });
});

describe('isValidIsoDate and toIsoDate', () => {
  it('accepts a real YYYY-MM-DD date', () => {
    expect(isValidIsoDate('2028-02-29')).toBe(true);
  });

  it('rejects a day that does not exist', () => {
    expect(isValidIsoDate('2026-02-29')).toBe(false);
  });

  it('turns a timestamp into a YYYY-MM-DD date in UTC', () => {
    expect(toIsoDate(now)).toBe('2026-11-28');
  });
});

describe('formatAsnNumber', () => {
  it('pads the number to 6 digits', () => {
    expect(formatAsnNumber(45)).toBe('ASN-000045');
    expect(formatAsnNumber(1)).toBe('ASN-000001');
  });

  it('rejects 0, negative and broken numbers', () => {
    expect(() => formatAsnNumber(0)).toThrow();
    expect(() => formatAsnNumber(-1)).toThrow();
    expect(() => formatAsnNumber(1.5)).toThrow();
  });
});
