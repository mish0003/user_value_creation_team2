import { describe, expect, it } from 'vitest';
import { isTodayOrLater, isValidDate } from '../src/lib/customs.js';

describe('isValidDate (US-HK-09)', () => {
  it('accepts a real date as YYYY-MM-DD', () => {
    expect(isValidDate('2026-12-12')).toBe(true);
    expect(isValidDate('2028-02-29')).toBe(true);
  });

  it('refuses another format or a day that does not exist', () => {
    expect(isValidDate('12-12-2026')).toBe(false);
    expect(isValidDate('2026-12-12T00:00:00Z')).toBe(false);
    expect(isValidDate('2026-02-30')).toBe(false);
    expect(isValidDate('')).toBe(false);
  });
});

describe('isTodayOrLater', () => {
  const now = new Date('2026-12-07T23:30:00Z');

  it('accepts today and later days (UTC)', () => {
    expect(isTodayOrLater('2026-12-07', now)).toBe(true);
    expect(isTodayOrLater('2026-12-08', now)).toBe(true);
  });

  it('refuses a day in the past', () => {
    expect(isTodayOrLater('2026-12-06', now)).toBe(false);
  });
});
