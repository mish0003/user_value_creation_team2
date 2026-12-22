import { etaAsTimestamp } from '../lib/dispatch.js';

// What the dispatch notice needs from a shipment
export interface DispatchNotice {
  poNumber: string;
  dispatchedAt: Date;
  eta: string; // YYYY-MM-DD
  // ordered_quantity only on a line shipped short (US-HK-11)
  lines: { line_number: number; sku: string; quantity: number; ordered_quantity?: number }[];
}

// The data of the event "po_dispatched" to the control tower (contracts.md, section 6): shows in the message feed.
// The outbox saves it with the shipment's own message_id (poDispatchedMessageId), so every resend is the same
// message and the control tower recognises a repeat (contracts.md, section 2; S3-17).
export function poDispatchedData(notice: DispatchNotice) {
  return {
    po_number: notice.poNumber,
    lines: notice.lines,
    dispatched_at: notice.dispatchedAt.toISOString(),
    eta: etaAsTimestamp(notice.eta),
  };
}

// The events "customs_hold" and "customs_released" (US-HK-09, US-HK-10, US-CT-05) are built in CustomsService
// and sent through the outbox as well. Not in contracts.md v1.1 yet; the fields are in the Hong Kong README.
