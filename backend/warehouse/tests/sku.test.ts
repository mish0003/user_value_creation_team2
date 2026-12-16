import { describe, it, expect } from 'vitest';
import { isValidSku } from '../src/lib/sku.js';

// Business rule (WH-01, US-WH-02): SKU + 2-digit product number + size letter + colour letter
describe('isValidSku', () => {
  it.each(['SKU02LW', 'SKU01SB', 'SKU01MW', 'SKU03MP'])('accepts %s', (sku) => {
    expect(isValidSku(sku)).toBe(true);
  });

  it.each([
    ['lower case', 'sku02lw'],
    ['a 1-digit product number', 'SKU2LW'],
    ['a 3-digit product number', 'SKU002LW'],
    ['no colour letter', 'SKU02L'],
    ['an extra letter', 'SKU02LWX'],
    ['a digit instead of a size letter', 'SKU0211'],
    ['a different prefix', 'PRD02LW'],
    ['spaces', 'SKU 02LW'],
    ['an empty text', ''],
  ])('rejects %s (%s)', (_name, sku) => {
    expect(isValidSku(sku)).toBe(false);
  });
});
