// Business rule: a purchase order number looks like PO-2026-000045 (contracts.md, section 1).
// "PO-", then a 4-digit year, then "-", then a 6-digit sequence number.
export const PO_NUMBER_PATTERN = /^PO-\d{4}-\d{6}$/;

export function isValidPoNumber(poNumber: string): boolean {
  return PO_NUMBER_PATTERN.test(poNumber);
}
