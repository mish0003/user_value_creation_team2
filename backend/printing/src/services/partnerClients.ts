import { getDhlUrl, PRINT_SHOP_ADDRESS } from '../lib/partners.js';
import { totalWeightKg } from '../lib/weights.js';

// Wait at most 5 seconds for a partner, so the print operator never waits forever
export const PARTNER_TIMEOUT_MS = 5000;

// DHL requires a size, so a product without a size is booked as "one size"
export const NO_SIZE = 'one size';

// The print job fields that the DHL booking and the event need
export interface PrintJobForShipping {
  id: number;
  orderNumber: string;
  productType: string;
  size: string | null;
  quantity: number;
  recipientName: string;
  street: string;
  houseNumber: string;
  postalCode: string;
  city: string;
  country: string;
}

// The parts of a partner's answer that we read (contracts.md, section 2: "data" on success, "error" on failure)
interface PartnerAnswer {
  data?: { shipment_id?: unknown };
  error?: { message?: string };
}

// The different values in a list, written as one text: ['Mug', 'Mug', 'T-shirt'] -> 'Mug, T-shirt'
export function describeDistinct(values: string[]): string {
  return [...new Set(values)].join(', ');
}

// The "data" of the DHL booking (contracts.md, section 5.3, US-PR-09): ONE booking for the whole order,
// when all its print jobs are printed. All jobs of an order go to the same address, so they share one package.
// DHL takes one product type, size and weight, so for a mixed order we send the list and the total weight.
// S3-19: the booking is saved in the outbox and sent from there, so it is made once and every retry sends the same text.
export function bookingData(jobs: PrintJobForShipping[]) {
  // All jobs belong to the same order and have the same delivery address; take it from the first one
  const first = jobs[0];

  return {
    order_number: first.orderNumber,
    product_type: describeDistinct(jobs.map((job) => job.productType)),
    size: describeDistinct(jobs.map((job) => job.size ?? NO_SIZE)),
    weight_kg: totalWeightKg(jobs),
    pickup_address: PRINT_SHOP_ADDRESS,
    delivery_address: {
      recipient_name: first.recipientName,
      street: first.street,
      house_number: first.houseNumber,
      postal_code: first.postalCode,
      city: first.city,
      country: first.country,
    },
  };
}

// The answer of a DHL call: the shipment number, or the reason why there is none
export interface BookingAnswer {
  shipmentId: string | null;
  error: string | null;
}

// S3-19: asks DHL if it already has a shipment to the customer for this order (GET /shipments?order_number=...&leg=...).
// The outbox asks this before every send, so a booking that DHL made but did not confirm in time is never made twice.
// Returns { shipmentId: null, error: null } when DHL has none, and an error when DHL cannot be reached.
export async function findCustomerShipment(orderNumber: string): Promise<BookingAnswer> {
  const query = new URLSearchParams({ order_number: orderNumber, leg: 'print_to_customer' });
  try {
    const response = await fetch(`${getDhlUrl()}/shipments?${query}`, { signal: AbortSignal.timeout(PARTNER_TIMEOUT_MS) });
    if (!response.ok) return { shipmentId: null, error: `HTTP ${response.status} when asking DHL for shipments` };
    const body = (await response.json().catch(() => null)) as { data?: { shipments?: { shipment_id?: unknown }[] } } | null;
    const found = body?.data?.shipments?.find((shipment) => typeof shipment.shipment_id === 'string');
    return { shipmentId: found ? String(found.shipment_id) : null, error: null };
  } catch (error) {
    return { shipmentId: null, error: error instanceof Error ? error.message : 'unknown error' };
  }
}

// S3-19: sends one saved booking (the full JSON message from the outbox) to DHL and reads the shipment number.
// It never throws, so the outbox can save the reason and try again later.
export async function postBooking(payload: string): Promise<BookingAnswer> {
  try {
    const response = await fetch(`${getDhlUrl()}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(PARTNER_TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => null)) as PartnerAnswer | null;
    if (!response.ok) {
      return { shipmentId: null, error: `HTTP ${response.status}${body?.error?.message ? `: ${body.error.message}` : ''}` };
    }
    const shipmentId = body?.data?.shipment_id;
    if (typeof shipmentId !== 'string') return { shipmentId: null, error: 'DHL did not return a shipment_id' };
    return { shipmentId, error: null };
  } catch (error) {
    return { shipmentId: null, error: error instanceof Error ? error.message : 'unknown error' };
  }
}

// #288: the events to the control tower are in controlTowerEvents.ts; they go through the outbox.

// #288: sends one saved outbox message (the full JSON message) to a partner.
// Returns null when it was delivered, or the reason why not. It never throws, so the outbox can save the reason.
// A 409 counts as delivered: the partner already has this message (contracts.md, section 2). Same as the web shop.
export async function postEnvelope(url: string, payload: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(PARTNER_TIMEOUT_MS),
    });
    if (response.ok || response.status === 409) return null;
    const body = (await response.json().catch(() => null)) as PartnerAnswer | null;
    return `HTTP ${response.status}${body?.error?.message ? `: ${body.error.message}` : ''}`;
  } catch (error) {
    return error instanceof Error ? error.message : 'unknown error';
  }
}
