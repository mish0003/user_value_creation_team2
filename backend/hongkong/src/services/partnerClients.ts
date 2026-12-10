import { createMeta } from '../lib/messages.js';
import { getControlTowerUrl } from '../lib/partners.js';
import { etaAsTimestamp } from '../lib/dispatch.js';

// Wait at most 5 seconds for the control tower, so the supplier never waits forever
const PARTNER_TIMEOUT_MS = 5000;

// What the dispatch notice needs from a shipment
export interface DispatchNotice {
  messageId: string; // stays the same when the notice is sent again (contracts.md, section 2)
  poNumber: string;
  dispatchedAt: Date;
  eta: string; // YYYY-MM-DD
  // ordered_quantity only on a line shipped short (US-HK-11)
  lines: { line_number: number; sku: string; quantity: number; ordered_quantity?: number }[];
}

// Event "po_dispatched" to the control tower (contracts.md, section 6): shows in the message feed.
// Throws an Error with a readable message when the control tower cannot be reached or answers with an error.
export async function sendPoDispatched(notice: DispatchNotice): Promise<void> {
  const response = await fetch(`${getControlTowerUrl()}/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      meta: createMeta('po_dispatched', notice.messageId),
      data: {
        po_number: notice.poNumber,
        lines: notice.lines,
        dispatched_at: notice.dispatchedAt.toISOString(),
        eta: etaAsTimestamp(notice.eta),
      },
    }),
    signal: AbortSignal.timeout(PARTNER_TIMEOUT_MS),
  });

  if (!response.ok) {
    // Some errors have no JSON body; then we only use the HTTP status
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(`${response.status} ${body?.error?.message ?? response.statusText}`);
  }
}

// Events "customs_hold" and "customs_released" to the control tower (US-HK-09, US-HK-10, US-CT-05):
// the control tower marks the orders that wait for the held SKUs "In customs", and clears them on the release.
// Not in contracts.md v1.1 yet (section 3 leaves "In customs" out); fields are in the Hong Kong README.
// Throws an Error with a readable message when the control tower cannot be reached or answers with an error.
export async function sendCustomsEvent(messageType: 'customs_hold' | 'customs_released', data: Record<string, unknown>): Promise<void> {
  const response = await fetch(`${getControlTowerUrl()}/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ meta: createMeta(messageType), data }),
    signal: AbortSignal.timeout(PARTNER_TIMEOUT_MS),
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(`${response.status} ${body?.error?.message ?? response.statusText}`);
  }
}
