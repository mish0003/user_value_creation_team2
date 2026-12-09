import { createMeta } from '../lib/messages.js';
import {
  BLANKS_SIZE,
  DHL_LEG,
  HONG_KONG_SUPPLIER_ADDRESS,
  WAREHOUSE_ADDRESS,
  describeContents,
  estimateWeightKg,
  getDhlBookingsUrl,
} from '../lib/dhl.js';

// Wait at most 5 seconds for DHL, like for the control tower
const DHL_TIMEOUT_MS = 5000;

export interface DhlBookingRequest {
  poNumber: string;
  lines: { sku: string; quantity: number }[];
}

// Books the transport Hong Kong → warehouse with DHL (POST /api/bookings, create_booking like Printing sends).
// The purchase order number is the booking's order_number, so the shipment shows up in DHL under PO-2026-000045.
// Returns DHL's shipment_id, or null when DHL_URL is not set (no booking).
// Throws an Error with a readable message when DHL cannot be reached or refuses.
export async function bookDhlTransport(request: DhlBookingRequest): Promise<string | null> {
  const url = getDhlBookingsUrl();
  if (!url) return null;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      meta: createMeta('create_booking'),
      data: {
        order_number: request.poNumber,
        leg: DHL_LEG,
        product_type: describeContents(request.lines),
        size: BLANKS_SIZE,
        weight_kg: estimateWeightKg(request.lines),
        pickup_address: HONG_KONG_SUPPLIER_ADDRESS,
        delivery_address: WAREHOUSE_ADDRESS,
      },
    }),
    signal: AbortSignal.timeout(DHL_TIMEOUT_MS),
  });

  const body = (await response.json().catch(() => null)) as { data?: { shipment_id?: unknown }; error?: { message?: string; details?: { message?: string }[] } } | null;
  if (!response.ok) {
    // e.g. 400 when this DHL version does not know PO numbers or the leg yet
    throw new Error(`${response.status} ${body?.error?.details?.[0]?.message ?? body?.error?.message ?? response.statusText}`);
  }
  const shipmentId = body?.data?.shipment_id;
  if (typeof shipmentId !== 'string') {
    throw new Error('DHL did not return a shipment_id');
  }
  return shipmentId;
}
