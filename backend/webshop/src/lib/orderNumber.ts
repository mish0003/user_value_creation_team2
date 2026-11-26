// Business rule: an order number looks like ORD-2026-000123 (contracts.md, section 1).
// "ORD-", then a 4-digit year, then "-", then a 6-digit sequence number.
// The web shop is the service that creates order numbers; every other service uses them unchanged.
export const ORDER_NUMBER_PATTERN = /^ORD-\d{4}-\d{6}$/;

export function isValidOrderNumber(orderNumber: string): boolean {
  return ORDER_NUMBER_PATTERN.test(orderNumber);
}

// Builds a new order number from the year and the next sequence number, e.g. (2026, 123) -> ORD-2026-000123
export function formatOrderNumber(year: number, sequence: number): string {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) {
    throw new RangeError('year must have 4 digits');
  }
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 999999) {
    throw new RangeError('sequence must be between 1 and 999999');
  }
  return `ORD-${year}-${String(sequence).padStart(6, '0')}`;
}
