// Business rule: an order number looks like ORD-2026-000123 (contracts.md, section 1).
// "ORD-", then a 4-digit year, then "-", then a 6-digit sequence number.
export const ORDER_NUMBER_PATTERN = /^ORD-\d{4}-\d{6}$/;

export function isValidOrderNumber(orderNumber: string): boolean {
  return ORDER_NUMBER_PATTERN.test(orderNumber);
}
