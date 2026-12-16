// Wait at most 5 seconds for a partner, so the warehouse user never waits forever
export const PARTNER_TIMEOUT_MS = 5000;

// The parts of a partner's answer that we read (contracts.md, section 2)
interface PartnerAnswer {
  data?: unknown;
  error?: { message?: string };
}

// The result of sending one outbox message: error is null when it was delivered,
// answer is the "data" of the partner's answer (e.g. DHL's shipment id), or null.
export interface SendResult {
  error: string | null;
  answer: unknown;
}

// Sends one stored outbox message (the full JSON envelope) to a partner, the same way as the web shop.
// A 409 counts as delivered: the partner already has this message (contracts.md, section 2), e.g. a retry
// of a purchase order that Hong Kong already received. Never throws: a failure is returned as the reason.
export async function postEnvelope(url: string, payload: string): Promise<SendResult> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(PARTNER_TIMEOUT_MS),
    });
    // Some answers have no JSON body; then we only use the HTTP status
    const body = (await response.json().catch(() => null)) as PartnerAnswer | null;
    if (response.ok) return { error: null, answer: body?.data ?? null };
    if (response.status === 409) return { error: null, answer: null };
    return { error: `HTTP ${response.status}${body?.error?.message ? `: ${body.error.message}` : ''}`, answer: null };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'unknown error', answer: null };
  }
}

// The fields of a DHL booking (contracts.md, section 5.3), for the leg from the warehouse to printing.
// No addresses: DHL knows the pickup (warehouse) and delivery (print service) addresses of this leg itself.
// Sent as create_booking to POST /bookings at DHL ('Sent to print'). When DHL marks the parcel Delivered,
// DHL tells printing the blanks are ready (blanks_ready), so the warehouse does not call printing itself.
export interface BlanksShipmentBooking {
  order_number: string;
  leg: 'warehouse_to_printing';
  product_type: string; // e.g. "Mug, Stuffed animal"
  size: string; // e.g. "L, S"
  weight_kg: number;
}

// Event "sent_to_print" to the control tower (contracts.md, section 6): sets the order to sent_to_print
export interface SentToPrintData {
  order_number: string;
}

// Event "low_stock" to the control tower (WH-05, US-WH-07): opens a low-stock alert with a reorder task
// (contracts: control tower README, US-CT-03)
export interface LowStockData {
  sku: string;
  available_quantity: number;
  reorder_point: number;
  reorder_quantity: number;
}

// Event "goods_received" to the control tower (WH-08, US-WH-09): shows in the feed and
// closes the low-stock alert of every SKU on the receipt (US-CT-03)
export interface GoodsReceivedData {
  po_number: string;
  lines: { line_number: number; sku: string; quantity: number }[]; // only the lines that arrived (quantity 1 or more)
  received_at: string; // ISO date-time
}

// Event "low_stock_resolved" to the control tower: the SKU is back at or above its reorder point without a goods
// receipt (e.g. a stock correction, a release or a lower reorder point), so its alert closes
export interface LowStockResolvedData {
  sku: string;
  available_quantity: number;
  reorder_point: number;
}

// create_purchase_order to Hong Kong (contracts.md, section 5.4; POST /purchase-orders at the supplier).
// Hong Kong answers with status received and its planned dispatch date (HK-02).
export interface PurchaseOrderData {
  po_number: string;
  lines: { line_number: number; sku: string; quantity: number }[];
}
