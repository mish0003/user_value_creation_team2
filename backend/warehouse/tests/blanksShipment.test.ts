import { describe, it, expect } from 'vitest';
import { bookingProductType, bookingSize, bookingWeightKg } from '../src/lib/blanksShipment.js';

// One parcel per order for DHL: the blanks from the warehouse to printing ('Sent to print')
const mugs = { productName: 'Mug', size: 'L', quantity: 2, weightGrams: 450 };
const animal = { productName: 'Stuffed animal', size: 'S', quantity: 1, weightGrams: 250 };

describe('bookingWeightKg', () => {
  it('adds up quantity × weight of one blank, in kg', () => {
    expect(bookingWeightKg([mugs])).toBe(0.9);
    expect(bookingWeightKg([mugs, animal])).toBe(1.15);
  });

  it('is null when a product has no weight, so it is reported instead of guessed', () => {
    expect(bookingWeightKg([mugs, { ...animal, weightGrams: 0 }])).toBeNull();
    expect(bookingWeightKg([])).toBeNull();
  });
});

describe('bookingProductType and bookingSize', () => {
  it('names every product and size of the order once', () => {
    expect(bookingProductType([mugs, animal, mugs])).toBe('Mug, Stuffed animal');
    expect(bookingSize([mugs, animal, mugs])).toBe('L, S');
  });

  it('uses "-" as the size when no product has one', () => {
    expect(bookingSize([{ ...mugs, size: null }])).toBe('-');
  });
});
