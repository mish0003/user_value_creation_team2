// Business rules for the demo customs hold (US-HK-09) and its release (US-HK-10), requirement HK-04:
// "A customs hold can be emulated with location and expected release date, and is pushed to the control tower."
// Use cases "Report customs hold" and "Release customs hold" in the Hong Kong use case diagram.

// Shipment statuses (Shipment.status in the database)
export const IN_TRANSIT = 'in_transit';
export const IN_CUSTOMS = 'in_customs';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

// A real calendar date in the format YYYY-MM-DD (contracts.md, section 1), so 2026-02-30 is refused
export function isValidDate(value: string): boolean {
  if (!DATE_REGEX.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// The expected release date may be today or later, never in the past. Compared in UTC, like all our dates.
export function isTodayOrLater(value: string, now: Date): boolean {
  return value >= now.toISOString().slice(0, 10);
}
