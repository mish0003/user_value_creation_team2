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

// The data of the create_booking message for the transport Hong Kong → warehouse (as Printing sends it).
// The purchase order number is the booking's order_number, so the shipment shows up in DHL under PO-2026-000045.
// The outbox saves it together with the dispatch and sends it to POST /api/bookings (S3-17).
export function bookingData(request: DhlBookingRequest) {
  return {
    order_number: request.poNumber,
    leg: DHL_LEG,
    product_type: describeContents(request.lines),
    size: BLANKS_SIZE,
    weight_kg: estimateWeightKg(request.lines),
    pickup_address: HONG_KONG_SUPPLIER_ADDRESS,
    delivery_address: WAREHOUSE_ADDRESS,
  };
}

// Whether DHL already has a Hong Kong → warehouse booking for this purchase order (GET /api/shipments).
// DHL does not recognise a repeated create_booking message and would book the transport twice, so the outbox
// asks this before it sends a booking (S3-17: never processed twice). Throws when DHL cannot be reached.
export async function hasDhlBooking(poNumber: string): Promise<boolean> {
  const bookingsUrl = getDhlBookingsUrl();
  if (!bookingsUrl) throw new Error('DHL_URL is not set');
  const url = `${bookingsUrl.replace(/\/bookings$/, '/shipments')}?order_number=${encodeURIComponent(poNumber)}&leg=${DHL_LEG}`;

  const response = await fetch(url, { signal: AbortSignal.timeout(DHL_TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} when asking DHL for the bookings of ${poNumber}`);
  }
  const body = (await response.json().catch(() => null)) as { data?: { shipments?: unknown[] } } | null;
  return (body?.data?.shipments?.length ?? 0) > 0;
}
