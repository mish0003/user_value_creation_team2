import { api, GATEWAY_URL } from '#lib/api.js';
import type { Role } from './role';

// US-CT-04: the reorder point and reorder quantity per SKU, as the warehouse keeps them (GET /warehouse/api/stock)
export interface ReorderSettingsRow {
  sku: string;
  name: string;
  size: string | null;
  colour: string | null;
  available_quantity: number;
  reorder_point: number;
  reorder_quantity: number;
  below_reorder_point: boolean;
}

// What the page shows after Save
export interface ReorderSettingsOutcome {
  kind: 'success' | 'warning' | 'error';
  message: string;
  row: ReorderSettingsRow | null; // the saved row, or null when nothing was saved
}

type ApiRequester = (path: string, options?: RequestInit) => Promise<unknown>;
type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

function isStockRow(value: unknown): value is ReorderSettingsRow & { on_product_list: boolean } {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return typeof row.sku === 'string'
    && typeof row.name === 'string'
    && typeof row.available_quantity === 'number'
    && typeof row.reorder_point === 'number'
    && typeof row.reorder_quantity === 'number'
    && typeof row.below_reorder_point === 'boolean'
    && typeof row.on_product_list === 'boolean';
}

// Only the fields this page needs, so the warehouse can add fields without breaking it
function toRow(row: ReorderSettingsRow): ReorderSettingsRow {
  return {
    sku: row.sku,
    name: row.name,
    size: row.size ?? null,
    colour: row.colour ?? null,
    available_quantity: row.available_quantity,
    reorder_point: row.reorder_point,
    reorder_quantity: row.reorder_quantity,
    below_reorder_point: row.below_reorder_point,
  };
}

// The SKUs on the client's product list with their reorder settings, through the API gateway
export async function loadReorderSettings(requester: ApiRequester = api) {
  try {
    const payload = await requester('/warehouse/api/stock', { signal: AbortSignal.timeout(5000) });
    const stock = (payload as { data?: { stock?: unknown } } | null)?.data?.stock;
    if (!Array.isArray(stock) || !stock.every(isStockRow)) {
      throw new Error('The warehouse returned an invalid stock list');
    }
    return { rows: stock.filter((row) => row.on_product_list).map(toRow), unavailable: false };
  } catch {
    return { rows: [] as ReorderSettingsRow[], unavailable: true };
  }
}

// Checks the form before sending: the reorder point is a whole number of 0 or more, the quantity 1 or more.
// Returns the error to show, or null when the values are fine.
export function reorderSettingsError(reorderPoint: number | null, reorderQuantity: number | null): string | null {
  if (reorderPoint === null || !Number.isInteger(reorderPoint) || reorderPoint < 0) {
    return 'The reorder point must be a whole number of 0 or more.';
  }
  if (reorderQuantity === null || !Number.isInteger(reorderQuantity) || reorderQuantity < 1) {
    return 'The reorder quantity must be a whole number of 1 or more.';
  }
  return null;
}

// The text after a successful save
export function savedMessage(row: ReorderSettingsRow, lowStockMessageSent: boolean, lowStockResolvedSent = false): string {
  const values = `${row.sku}: reorder point ${row.reorder_point}, reorder quantity ${row.reorder_quantity}. The warehouse uses the new values.`;
  if (lowStockResolvedSent) {
    return `${values} ${row.available_quantity} available is no longer below the reorder point, so its low-stock alert is closed.`;
  }
  if (lowStockMessageSent) {
    return `${values} ${row.available_quantity} available is below the new reorder point, so the warehouse sent a low-stock alert.`;
  }
  return values;
}

// Save: sends the new values with the chosen role to the warehouse (PUT /warehouse/api/stock/{sku}/reorder-settings).
// fetch instead of api(), because the error message from the answer body is needed (e.g. 403 for an operator).
export async function saveReorderSettings(
  sku: string,
  reorderPoint: number,
  reorderQuantity: number,
  role: Role,
  fetcher: Fetcher = fetch,
): Promise<ReorderSettingsOutcome> {
  try {
    const response = await fetcher(`${GATEWAY_URL}/warehouse/api/stock/${sku}/reorder-settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        meta: { message_type: 'reorder_settings', source: 'controltower', version: 1 },
        data: { reorder_point: reorderPoint, reorder_quantity: reorderQuantity, role },
      }),
      signal: AbortSignal.timeout(5000),
    });
    const body = await response.json().catch(() => null);

    if (!response.ok) {
      const message = body?.error?.message ?? `${response.status} ${response.statusText}`;
      return { kind: 'error', message, row: null };
    }

    const row = toRow(body.data.stock);
    const message = savedMessage(row, body.data.low_stock_message_sent === true, body.data.low_stock_resolved_sent === true);
    if (body.data.warning) return { kind: 'warning', message: `${message} ${body.data.warning}.`, row };
    return { kind: 'success', message, row };
  } catch {
    return { kind: 'error', message: 'The warehouse could not be reached. Nothing was changed.', row: null };
  }
}
