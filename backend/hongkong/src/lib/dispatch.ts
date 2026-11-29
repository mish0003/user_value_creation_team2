// Business rules for dispatching a purchase order (HK-03, T20).

// Sea freight from Hong Kong to the Middelburg warehouse takes about 15 days (the seeded dispatched PO).
// Configurable with TRANSIT_DAYS; to be confirmed with the client.
export const DEFAULT_TRANSIT_DAYS = 15;

export function getTransitDays(): number {
  const value = Number(process.env.TRANSIT_DAYS);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_TRANSIT_DAYS;
}

// ETA at the warehouse = dispatch date + transit days, as YYYY-MM-DD.
// Works in UTC, so the result does not depend on the time zone of the computer.
export function calculateEta(dispatchedAt: Date, transitDays: number): string {
  if (!Number.isInteger(transitDays) || transitDays <= 0) {
    throw new Error('transitDays must be a whole number above 0');
  }
  const date = new Date(Date.UTC(dispatchedAt.getUTCFullYear(), dispatchedAt.getUTCMonth(), dispatchedAt.getUTCDate()));
  date.setUTCDate(date.getUTCDate() + transitDays);
  return date.toISOString().slice(0, 10);
}

// The ASN (advance shipping notice) number of a purchase order's shipment: PO-2026-000045 -> ASN-000045.
// One shipment per purchase order, because the prototype only dispatches the full order (HK-06 comes later).
export function formatAsnNumber(poNumber: string): string {
  return `ASN-${poNumber.slice(-6)}`;
}

// The control tower expects timestamps in its events (contracts.md, sections 1 and 6),
// so the ETA date is sent as midnight UTC of that day: 2026-12-08 -> 2026-12-08T00:00:00Z
export function etaAsTimestamp(eta: string): string {
  return `${eta}T00:00:00Z`;
}
