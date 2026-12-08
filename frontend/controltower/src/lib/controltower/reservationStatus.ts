import { GATEWAY_URL } from '#lib/api.js';

// US-WH-14: the warehouse's reservation of one order line (GET /warehouse/api/reservations?order_number=...)
export interface ReservationLine {
  reservation_ref: string;
  line_number: number;
  sku: string;
  quantity: number;
  status: string; // reserved, picked or released (contracts.md)
  updated_at: string;
}

// What the request found: the lines, no reservation at all, or no answer from the warehouse
export type ReservationStatusResult =
  | { kind: 'found'; lines: ReservationLine[] }
  | { kind: 'none'; message: string }
  | { kind: 'unavailable'; message: string };

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

function isReservationLine(value: unknown): value is ReservationLine {
  if (!value || typeof value !== 'object') return false;
  const line = value as Record<string, unknown>;
  return typeof line.reservation_ref === 'string'
    && typeof line.line_number === 'number'
    && typeof line.sku === 'string'
    && typeof line.quantity === 'number'
    && typeof line.status === 'string'
    && typeof line.updated_at === 'string';
}

// The status in the words of the control tower operator
export function reservationStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    reserved: 'Reserved (stock held)',
    picked: 'Picked (sent to print)',
    released: 'Released (stock given back)',
  };
  return labels[status] ?? status;
}

// One sentence over all lines, e.g. "Stock is held for 1 of 2 lines."
export function reservationSummary(lines: ReservationLine[]): string {
  const held = lines.filter((line) => line.status === 'reserved').length;
  const picked = lines.filter((line) => line.status === 'picked').length;
  if (held === lines.length) return 'Stock is held for every line.';
  if (picked === lines.length) return 'Every line is picked: the blanks went to printing.';
  if (held === 0 && picked === 0) return 'No stock is held: every line was released.';
  return `Stock is held for ${held} of ${lines.length} lines.`;
}

// The request with the order number (US-WH-14). fetch instead of api(), because a 404 means
// "no reservation for this order", which the operator should see as an answer, not as an error.
export async function loadReservationStatus(orderNumber: string, fetcher: Fetcher = fetch): Promise<ReservationStatusResult> {
  try {
    const response = await fetcher(
      `${GATEWAY_URL}/warehouse/api/reservations?order_number=${encodeURIComponent(orderNumber)}`,
      { signal: AbortSignal.timeout(5000) },
    );
    if (response.status === 404) {
      return { kind: 'none', message: `The warehouse has no reservation for ${orderNumber}.` };
    }
    if (!response.ok) throw new Error(`${response.status}`);

    const body = (await response.json()) as { data?: { reservations?: unknown } } | null;
    const lines = body?.data?.reservations;
    if (!Array.isArray(lines) || !lines.every(isReservationLine)) throw new Error('invalid answer');
    return { kind: 'found', lines: [...lines].sort((a, b) => a.line_number - b.line_number) };
  } catch {
    return { kind: 'unavailable', message: 'The warehouse could not be reached. Please try again.' };
  }
}
