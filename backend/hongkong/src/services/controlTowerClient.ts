import { createMeta } from '../lib/messages.js';
import { getControlTowerUrl } from '../lib/partners.js';

// Wait at most 5 seconds for the control tower, so the supplier employee never waits forever
const CONTROL_TOWER_TIMEOUT_MS = 5000;

// Everything the po_dispatched event needs (contracts.md, section 6)
export interface PoDispatchedNotice {
  messageId: string;
  poNumber: string;
  asnNumber: string;
  dispatchedAt: Date;
  eta: string;
  lines: { lineNumber: number; sku: string; quantity: number }[];
}

// The body of the po_dispatched event. asn_number is not in contracts v1.1 yet (open point in the
// Dispatch Shipment specification); the control tower stores the whole envelope, so it does no harm.
export function buildPoDispatchedData(notice: PoDispatchedNotice) {
  return {
    po_number: notice.poNumber,
    asn_number: notice.asnNumber,
    lines: notice.lines.map((line) => ({
      line_number: line.lineNumber,
      sku: line.sku,
      quantity: line.quantity,
    })),
    dispatched_at: notice.dispatchedAt.toISOString(),
    eta: notice.eta,
  };
}

// Sends po_dispatched to POST /events at the control tower (contracts.md, section 5.5).
// Throws an Error with a readable message when the control tower cannot be reached or answers with an error.
export async function sendPoDispatched(notice: PoDispatchedNotice): Promise<void> {
  const response = await fetch(`${getControlTowerUrl()}/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // The stored message_id is reused, so a resend keeps its original message_id (CT-23)
    body: JSON.stringify({ meta: createMeta('po_dispatched', notice.messageId), data: buildPoDispatchedData(notice) }),
    signal: AbortSignal.timeout(CONTROL_TOWER_TIMEOUT_MS),
  });

  if (!response.ok) {
    // Some errors have no JSON body; then we only use the HTTP status
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    const reason = body?.error?.message ?? response.statusText;
    throw new Error(`${response.status} ${reason}`);
  }
}
