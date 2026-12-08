// Rules for the DHL booking of an order's blanks from the warehouse to printing ('Sent to print').
// One parcel per order: DHL tells printing "blanks ready" once, when that parcel is delivered.

// One picked order line with what DHL needs to know about its product
export interface PickedBlank {
  productName: string; // e.g. Mug
  size: string | null;
  quantity: number;
  weightGrams: number; // one blank; 0 = not known
}

// "Mug, Stuffed animal": every product of the order once, in order
export function bookingProductType(blanks: PickedBlank[]): string {
  return [...new Set(blanks.map((blank) => blank.productName))].join(', ');
}

// "L, S": every size once; "-" when no product has a size
export function bookingSize(blanks: PickedBlank[]): string {
  const sizes = [...new Set(blanks.map((blank) => blank.size).filter((size): size is string => !!size))];
  return sizes.length > 0 ? sizes.join(', ') : '-';
}

// The parcel's weight in kg (quantity × weight of one blank, added up), or null when a product's weight is not known.
// DHL refuses a booking without a positive weight, so an unknown weight is reported instead of guessed.
export function bookingWeightKg(blanks: PickedBlank[]): number | null {
  if (blanks.length === 0 || blanks.some((blank) => blank.weightGrams <= 0)) return null;
  const grams = blanks.reduce((sum, blank) => sum + blank.quantity * blank.weightGrams, 0);
  return grams / 1000;
}
