// Business rules for the replenishment lead time (US-HK-08), requirement HK-05:
// "Replenishment lead time is a configurable value (default 3 weeks)."
// Planned dispatch date of a new purchase order = date received + lead time (US-HK-02).

// The lead time the supplier may set, in days: at least 1 day, at most 120 days (about 4 months)
export const MIN_LEAD_TIME_DAYS = 1;
export const MAX_LEAD_TIME_DAYS = 120;

// A lead time in days as the supplier reads it, e.g. 21 -> '21 days (3 weeks)', 10 -> '10 days'
export function describeLeadTime(days: number): string {
  const inDays = `${days} ${days === 1 ? 'day' : 'days'}`;
  if (days % 7 !== 0) return inDays;
  const weeks = days / 7;
  return `${inDays} (${weeks} ${weeks === 1 ? 'week' : 'weeks'})`;
}
