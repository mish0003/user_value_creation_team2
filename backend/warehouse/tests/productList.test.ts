import { describe, it, expect } from 'vitest';
import { isOnProductList, onlyProductList } from '../src/lib/productList.js';

// Business rule (WH-01, WH-13, US-WH-12): only SKUs on the client's fixed product list reach the web shop
describe('isOnProductList', () => {
  it('is true for a SKU on the product list', () => {
    expect(isOnProductList({ onProductList: true })).toBe(true);
  });

  it('is false for a SKU that is not on the product list', () => {
    expect(isOnProductList({ onProductList: false })).toBe(false);
  });
});

describe('onlyProductList', () => {
  it('keeps only the SKUs on the product list, in the same order', () => {
    const products = [
      { sku: 'SKU01SB', onProductList: true },
      { sku: 'SKU09XX', onProductList: false },
      { sku: 'SKU02LW', onProductList: true },
    ];

    expect(onlyProductList(products).map((product) => product.sku)).toEqual(['SKU01SB', 'SKU02LW']);
  });

  it('returns an empty list when no SKU is on the product list', () => {
    expect(onlyProductList([{ sku: 'SKU09XX', onProductList: false }])).toEqual([]);
  });
});
