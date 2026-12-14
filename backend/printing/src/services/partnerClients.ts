import { createMeta } from '../lib/messages.js';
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

// Sends one JSON message in the meta/data format and returns the parsed answer.
// Throws an Error with a readable message when the partner cannot be reached or answers with an error.
async function postMessage(url: string, messageType: string, data: object): Promise<PartnerAnswer | null> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ meta: createMeta(messageType), data }),
    signal: AbortSignal.timeout(PARTNER_TIMEOUT_MS),
  });

  // Some errors have no JSON body; then we only use the HTTP status
  const body = (await response.json().catch(() => null)) as PartnerAnswer | null;
  if (!response.ok) {
    const reason = body?.error?.message ?? response.statusText;
    throw new Error(`${response.status} ${reason}`);
  }
  return body;
}

// The different values in a list, written as one text: ['Mug', 'Mug', 'T-shirt'] -> 'Mug, T-shirt'
export function describeDistinct(values: string[]): string {
  return [...new Set(values)].join(', ');
}

// POST /bookings at DHL (contracts.md, section 5.3, US-PR-09): ONE booking for the whole order,
// when all its print jobs are printed. All jobs of an order go to the same address, so they share one package.
// DHL takes one product type, size and weight, so for a mixed order we send the list and the total weight.
// Returns the shipment_id, e.g. SHP-000312.
export async function bookShipment(jobs: PrintJobForShipping[]): Promise<string> {
  // All jobs belong to the same order and have the same delivery address; take it from the first one
  const first = jobs[0];

  const body = await postMessage(`${getDhlUrl()}/bookings`, 'create_booking', {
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
  });

  const shipmentId = body?.data?.shipment_id;
  if (typeof shipmentId !== 'string') {
    throw new Error('DHL did not return a shipment_id');
  }
  return shipmentId;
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
