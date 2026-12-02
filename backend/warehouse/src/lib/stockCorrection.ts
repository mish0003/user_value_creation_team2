// Rules for a stock correction (WH-16, US-WH-15): the new quantity on hand in Middelburg after a recount.

// A correction may not go below what is already reserved: those blanks are promised to orders,
// and available stock (on hand − reserved) may never be negative.
export function canCorrectTo(quantityOnHand: number, quantityReserved: number): boolean {
  return quantityOnHand >= quantityReserved;
}

// How much the stock on hand changes, e.g. 30 -> 8 gives -22; saved on the ADJUSTMENT stock movement
export function correctionChange(previousQuantityOnHand: number, quantityOnHand: number): number {
  return quantityOnHand - previousQuantityOnHand;
}

// The error message when a correction would go below the reserved stock
export function belowReservedMessage(sku: string, quantityOnHand: number, quantityReserved: number): string {
  return `${sku} cannot be corrected to ${quantityOnHand}: ${quantityReserved} are reserved for orders`;
}
