import type { CustomerType } from '../types/index.js';

// Business rules for customer accounts (US-WS-01, US-WS-02).

// A personal account places B2C orders, a business account places B2B orders
export const ACCOUNT_TYPES = ['personal', 'business'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export function customerTypeFor(accountType: string): CustomerType {
  return accountType === 'business' ? 'B2B' : 'B2C';
}

// A business account cannot be created without a company name. A personal account never stores one.
export function companyNameFor(accountType: AccountType, companyName: string | null | undefined): string | null {
  if (accountType === 'personal') {
    return null;
  }
  const name = (companyName ?? '').trim();
  if (name === '') {
    throw new RangeError('A business account needs a company name');
  }
  return name;
}

// Each email address can only be registered once, whatever its capitals or spaces: " Fiona@Example.com" = "fiona@example.com"
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}
