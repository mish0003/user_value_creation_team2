// Rules for "Dispatch shipment" (use case specification Dispatch Shipment)

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

// A real calendar date in the format YYYY-MM-DD (contracts.md, section 1: dates)
export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_REGEX.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// Today as YYYY-MM-DD in UTC
export function toIsoDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

// BR4: the ETA at the warehouse is not before today
export function isEtaAllowed(eta: string, now: Date): boolean {
  return isValidIsoDate(eta) && eta >= toIsoDate(now);
}

// ASN number of a shipment, e.g. 45 -> ASN-000045
export function formatAsnNumber(sequence: number): string {
  if (!Number.isInteger(sequence) || sequence <= 0) {
    throw new Error('sequence must be a whole number above 0');
  }
  return `ASN-${String(sequence).padStart(6, '0')}`;
}
