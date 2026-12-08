import { createMeta } from '../lib/messages.js';
import { getControlTowerUrl, getDhlUrl } from '../lib/partners.js';

// Wait at most 5 seconds for a partner, so the warehouse user never waits forever
const PARTNER_TIMEOUT_MS = 5000;

// The part of a partner's answer that we read on failure (contracts.md, section 2)
interface PartnerAnswer {
  error?: { message?: string };
}

// Sends one JSON message in the meta/data format and returns the partner's answer (null when it has no JSON body).
// Throws an Error with a readable message when the partner cannot be reached or answers with an error.
async function postMessage(url: string, messageType: string, data: object): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ meta: createMeta(messageType), data }),
    signal: AbortSignal.timeout(PARTNER_TIMEOUT_MS),
  });

  if (!response.ok) {
    // Some errors have no JSON body; then we only use the HTTP status
    const body = (await response.json().catch(() => null)) as PartnerAnswer | null;
    const reason = body?.error?.message ?? response.statusText;
    throw new Error(`${response.status} ${reason}`);
  }
  return response.json().catch(() => null);
}

// The fields of a DHL booking (contracts.md, section 5.3), for the leg from the warehouse to printing.
// No addresses: DHL knows the pickup (warehouse) and delivery (print service) addresses of this leg itself.
export interface BlanksShipmentBooking {
  order_number: string;
  leg: 'warehouse_to_printing';
  product_type: string; // e.g. "Mug, Stuffed animal"
  size: string; // e.g. "L, S"
  weight_kg: number;
}

// POST /bookings at DHL: DHL brings the order's blanks from the warehouse to printing ('Sent to print').
// When DHL marks the parcel Delivered, DHL tells printing the blanks are ready (blanks_ready), so the warehouse
// no longer calls printing itself. Returns DHL's shipment id, e.g. SHP-000312.
export async function sendBlanksShipmentBooking(booking: BlanksShipmentBooking): Promise<string | null> {
  const answer = (await postMessage(`${getDhlUrl()}/bookings`, 'create_booking', booking)) as
    | { data?: { shipment_id?: unknown } }
    | null;
  return typeof answer?.data?.shipment_id === 'string' ? answer.data.shipment_id : null;
}

// Event "sent_to_print" to the control tower (contracts.md, section 6): sets the order to sent_to_print
export async function sendSentToPrintEvent(orderNumber: string): Promise<void> {
  await postMessage(`${getControlTowerUrl()}/events`, 'sent_to_print', { order_number: orderNumber });
}

// The fields of the low_stock event (contracts: control tower README, US-CT-03)
export interface LowStockData {
  sku: string;
  available_quantity: number;
  reorder_point: number;
  reorder_quantity: number;
}

// Event "low_stock" to the control tower (WH-05, US-WH-07): opens a low-stock alert with a reorder task
export async function sendLowStockEvent(data: LowStockData): Promise<void> {
  await postMessage(`${getControlTowerUrl()}/events`, 'low_stock', data);
}

// The fields of the goods_received event (contracts: control tower README, US-CT-03)
export interface GoodsReceivedData {
  po_number: string;
  lines: { line_number: number; sku: string; quantity: number }[]; // only the lines that arrived (quantity 1 or more)
  received_at: string; // ISO date-time
}

// Event "goods_received" to the control tower (WH-08, US-WH-09): shows in the feed and
// closes the low-stock alert of every SKU on the receipt (US-CT-03)
export async function sendGoodsReceivedEvent(data: GoodsReceivedData): Promise<void> {
  await postMessage(`${getControlTowerUrl()}/events`, 'goods_received', data);
}

// The fields of the low_stock_resolved event (proposed for contracts.md, section 6)
export interface LowStockResolvedData {
  sku: string;
  available_quantity: number;
  reorder_point: number;
}

// Event "low_stock_resolved" to the control tower: the SKU is back at or above its reorder point without a goods
// receipt (e.g. a stock correction, a release, a sellable return or a lower reorder point), so its alert closes
export async function sendLowStockResolvedEvent(data: LowStockResolvedData): Promise<void> {
  await postMessage(`${getControlTowerUrl()}/events`, 'low_stock_resolved', data);
}
