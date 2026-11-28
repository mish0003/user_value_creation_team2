import { describe, it, expect } from 'vitest';
import { getWeightKg, DEFAULT_WEIGHT_KG } from '../src/lib/weights.js';

// BR3: the DHL weight is a fixed value per product type
describe('getWeightKg', () => {
  it('gives 0.8 kg for a mug', () => {
    expect(getWeightKg('Mug')).toBe(0.8);
  });

  it('gives the default weight for a product type that is not in the list', () => {
    expect(getWeightKg('Poster')).toBe(DEFAULT_WEIGHT_KG);
  });
});
