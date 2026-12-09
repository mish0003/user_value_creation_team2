export const TIME_ZONE = 'Europe/Amsterdam';
const display = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE, day: '2-digit', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
});
const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function localParts(date: Date) {
  return Object.fromEntries(parts.formatToParts(date).map(p => [p.type, p.value]));
}
function wallTime(date: Date) {
  const p = localParts(date);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export function formatTimestamp(value: string | null | undefined): string {
  if (!value) return 'Not supplied';
  // Calendar dates are not UTC instants: do not shift promises or retry dates.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Invalid time' : display.format(date);
}
// datetime-local has no offset. Resolve the entered Amsterdam wall time independently
// of the operator's computer timezone. Reject DST gaps and repeated clock hours.
export function reviewTimeToUtc(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error('Choose a valid Amsterdam review time.');
  const approximate = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(approximate)) throw new Error('Choose a valid Amsterdam review time.');
  const candidates = [approximate - 3600000, approximate - 7200000]
    .filter(time => wallTime(new Date(time)) === value);
  if (candidates.length !== 1) throw new Error('This Amsterdam time is skipped or repeated when the clocks change. Choose another review time.');
  return new Date(candidates[0]).toISOString();
}
