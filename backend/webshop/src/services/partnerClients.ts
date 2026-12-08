import { createMeta } from '../lib/messages.js';
import { AppError } from '../lib/errors.js';
import { getControlTowerUrl, getWarehouseUrl } from '../lib/partners.js';
import type { Shortfall } from '../lib/orderRules.js';

export type { Shortfall };

// Wait at most 5 seconds for a partner, so the customer never waits forever
export const PARTNER_TIMEOUT_MS = 5000;

// One product from the warehouse product list (contracts.md, section 5.1)
export interface Product {
  sku: string;
  name: string;
  size: string | null;
  colour: string | null;
  unit_price_cents: number;
  available_quantity: number;
}

// One reserved order line (contracts.md, section 5.1, POST /reservations)
export interface Reservation {
  line_number: number;
  reservation_ref: string;
  sku: string;
  quantity: number;
}

// An order as the control tower knows it: GetOrderStatus (contracts.md, section 5.5). The control tower owns the status.
export interface ControlTowerOrder {
  order_number: string;
  status: string; // received_reserved, sent_to_print, printed_ready, in_transit, delivered
  open_exceptions: string[]; // e.g. print_breakdown, failed_delivery
  promised_delivery_date: string;
  last_update_at?: string;
  eta?: string | null;
}

// The parts of a partner's answer that we read (contracts.md, section 2: "data" on success, "error" on failure)
interface PartnerAnswer {
  data?: Record<string, unknown>;
  error?: { code?: string; message?: string; details?: unknown[] };
}

// Calls a partner and returns the HTTP status and parsed body.
// Throws a 502 AppError when the partner cannot be reached at all.
async function call(service: string, url: string, init: RequestInit = {}): Promise<{ status: number; body: PartnerAnswer | null }> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(PARTNER_TIMEOUT_MS) });
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown error';
    throw new AppError(502, `${service.toUpperCase()}_UNAVAILABLE`, `The ${service} could not be reached: ${reason}`);
  }
  // Some answers have no JSON body (e.g. 204); then we only use the HTTP status
  const body = (await response.json().catch(() => null)) as PartnerAnswer | null;
  return { status: response.status, body };
}

function unexpected(service: string, status: number, body: PartnerAnswer | null): AppError {
  const reason = body?.error?.message ?? `HTTP ${status}`;
  return new AppError(502, `${service.toUpperCase()}_UNAVAILABLE`, `The ${service} answered with an error: ${reason}`);
}

// GET /products at the warehouse (contracts.md, section 5.1, WH-13)
export async function fetchProducts(): Promise<Product[]> {
  const { status, body } = await call('warehouse', `${getWarehouseUrl()}/products`);
  const products = body?.data?.products;
  if (status !== 200 || !Array.isArray(products)) {
    throw unexpected('warehouse', status, body);
  }
  return products as Product[];
}

// GET /stock/availability at the warehouse (contracts.md, section 5.1, WH-03, US-WH-04).
// Returns how many units of one SKU are available. Reserves nothing.
export async function fetchAvailableQuantity(sku: string, quantity: number): Promise<number> {
  const query = new URLSearchParams({ sku, quantity: String(quantity) });
  const { status, body } = await call('warehouse', `${getWarehouseUrl()}/stock/availability?${query}`);
  if (status === 404) {
    return 0; // not on the product list: nothing can be ordered
  }
  const available = body?.data?.available_quantity;
  if (status !== 200 || typeof available !== 'number') {
    throw unexpected('warehouse', status, body);
  }
  return available;
}

// POST /reservations at the warehouse (contracts.md, section 5.1, WH-04). All lines are reserved together, or none.
// Throws 409 INSUFFICIENT_STOCK with the shortfall per line when the stock is too low.
export async function reserveStock(
  orderNumber: string,
  lines: { line_number: number; sku: string; quantity: number }[],
): Promise<Reservation[]> {
  const { status, body } = await call('warehouse', `${getWarehouseUrl()}/reservations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ meta: createMeta('create_reservation'), data: { order_number: orderNumber, lines } }),
  });

  if (status === 409 && body?.error?.code === 'INSUFFICIENT_STOCK') {
    throw new AppError(409, 'INSUFFICIENT_STOCK', body.error.message ?? 'Not enough stock', body.error.details ?? []);
  }

  const reservations = body?.data?.reservations;
  if (status !== 201 || !Array.isArray(reservations)) {
    throw unexpected('warehouse', status, body);
  }
  return reservations as Reservation[];
}

// DELETE /reservations/{reservation_ref} at the warehouse (contracts.md, section 5.1).
// Used when the order could not be stored after the stock was reserved. Never throws: a failed release is only logged.
export async function releaseReservation(reservationRef: string): Promise<void> {
  try {
    const { status } = await call('warehouse', `${getWarehouseUrl()}/reservations/${encodeURIComponent(reservationRef)}`, { method: 'DELETE' });
    if (status !== 204 && status !== 404) {
      console.error(`Could not release reservation ${reservationRef}: HTTP ${status}`);
    }
  } catch (error) {
    console.error(`Could not release reservation ${reservationRef}:`, error instanceof Error ? error.message : error);
  }
}

// Sends one stored outbox message (the full JSON envelope) to a partner.
// Returns null when it was delivered, or the reason why not.
// A 409 counts as delivered: the partner already has this message or this print job (contracts.md, section 2).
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

// GET /orders/{order_number} at the control tower (contracts.md, section 5.5, US-WS-10).
// Returns null when the control tower does not know the order (404). Throws 502 when it cannot be reached.
export async function getControlTowerOrder(orderNumber: string): Promise<ControlTowerOrder | null> {
  const { status, body } = await call('controltower', `${getControlTowerUrl()}/orders/${encodeURIComponent(orderNumber)}`);
  if (status === 404) {
    return null;
  }
  const data = body?.data as ControlTowerOrder | undefined;
  if (status !== 200 || !data || typeof data.status !== 'string') {
    throw unexpected('controltower', status, body);
  }
  return {
    order_number: data.order_number,
    status: data.status,
    open_exceptions: Array.isArray(data.open_exceptions) ? data.open_exceptions : [],
    promised_delivery_date: data.promised_delivery_date,
    last_update_at: data.last_update_at,
    eta: data.eta ?? null,
  };
}
