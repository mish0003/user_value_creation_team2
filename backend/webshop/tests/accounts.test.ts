import { describe, expect, it } from 'vitest';
import { companyNameFor, customerTypeFor, normaliseEmail } from '../src/lib/accounts.js';

describe('customerTypeFor (US-WS-01)', () => {
  it('handles a personal account as B2C and a business account as B2B', () => {
    expect(customerTypeFor('personal')).toBe('B2C');
    expect(customerTypeFor('business')).toBe('B2B');
  });
});

describe('companyNameFor (US-WS-01)', () => {
  it('requires a company name for a business account', () => {
    expect(() => companyNameFor('business', undefined)).toThrow(RangeError);
    expect(() => companyNameFor('business', null)).toThrow(RangeError);
    expect(() => companyNameFor('business', '   ')).toThrow(RangeError);
  });

  it('keeps the trimmed company name of a business account', () => {
    expect(companyNameFor('business', '  Zeeland Events ')).toBe('Zeeland Events');
  });

  it('never stores a company name for a personal account', () => {
    expect(companyNameFor('personal', 'Zeeland Events')).toBeNull();
    expect(companyNameFor('personal', undefined)).toBeNull();
  });
});

describe('normaliseEmail (US-WS-01: each email address only once)', () => {
  it('ignores capitals and surrounding spaces', () => {
    expect(normaliseEmail(' Fiona@Example.COM ')).toBe('fiona@example.com');
  });
});
