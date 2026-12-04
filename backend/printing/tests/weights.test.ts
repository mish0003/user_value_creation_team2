import { describe, it, expect } from 'vitest';
import { getWeightKg, totalWeightKg, DEFAULT_WEIGHT_KG } from '../src/lib/weights.js';

// BR3: the DHL weight is a fixed value per product type
describe('getWeightKg', () => {
  it('gives 0.8 kg for a mug', () => {
    expect(getWeightKg('Mug')).toBe(0.8);
  });

  it('gives the default weight for a product type that is not in the list', () => {
    expect(getWeightKg('Poster')).toBe(DEFAULT_WEIGHT_KG);
  });
});

// US-PR-09: the weight of the whole package counts every product and its quantity
describe('totalWeightKg', () => {
  it('multiplies the weight by the quantity: 3 mugs are 2.4 kg', () => {
    expect(totalWeightKg([{ productType: 'Mug', quantity: 3 }])).toBe(2.4);
  });

  it('adds up all products of a mixed order', () => {
    expect(totalWeightKg([
      { productType: 'Mug', quantity: 2 },
      { productType: 'Poster', quantity: 1 },
    ])).toBe(2.6);
  });
});
