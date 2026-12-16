// Business rule: a purchase order number looks like PO-2026-000045 (contracts.md, section 1).
// "PO-", then a 4-digit year, then "-", then a 6-digit sequence number.
export const PO_NUMBER_PATTERN = /^PO-\d{4}-\d{6}$/;

export function isValidPoNumber(poNumber: string): boolean {
  return PO_NUMBER_PATTERN.test(poNumber);
}

// The next purchase order number of a year (S3-12): one higher than the last one of that year,
// or PO-2026-000001 for the first one. lastPoNumber is the highest number of that year, or null.
export function nextPoNumber(year: number, lastPoNumber: string | null): string {
  const last = lastPoNumber !== null && lastPoNumber.startsWith(`PO-${year}-`) ? Number(lastPoNumber.slice(8)) : 0;
  return `PO-${year}-${String(last + 1).padStart(6, '0')}`;
}
