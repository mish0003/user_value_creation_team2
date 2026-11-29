// Business rule from the warehouse ERD: available to promise = quantity on hand − quantity reserved.
// It is calculated, not stored, and returned by the API as available_quantity.
// Stock in transit or still in Hong Kong is not available: the customer can only get what is in Middelburg.
export function calculateAvailableQuantity(quantityOnHand: number, quantityReserved: number): number {
  // Never below 0, even if the stored numbers are wrong
  return Math.max(quantityOnHand - quantityReserved, 0);
}
