import type { ControlTowerEvent } from './alerts';

// US-HK-11: Hong Kong dispatched fewer units than ordered. The po_dispatched notice then carries ordered_quantity on
// each line that was shipped short (no ordered_quantity means the line is shipped in full).

export interface ShortLine {
  sku: string;
  shipped: number;
  ordered: number;
}

// The lines of a dispatch notice that were shipped short
export function shortLinesOf(dispatch: ControlTowerEvent | undefined): ShortLine[] {
  const lines = Array.isArray(dispatch?.data?.lines) ? (dispatch.data.lines as Record<string, unknown>[]) : [];
  return lines.flatMap((line) =>
    typeof line.sku === 'string' && typeof line.quantity === 'number' && typeof line.ordered_quantity === 'number' && line.quantity < line.ordered_quantity
      ? [{ sku: line.sku, shipped: line.quantity, ordered: line.ordered_quantity }]
      : [],
  );
}

// The low-stock issue for a SKU whose incoming purchase order was shipped short, e.g.
// 'Low stock: 5 available, reorder point 20. PO-2026-000045 was shipped short: 60 of 100 SKU01SB, reorder the missing 40'
// Without a shortfall for that SKU the issue stays as it is.
export function withShortShipment(issue: string, incoming: ControlTowerEvent | undefined, sku: string): string {
  const line = shortLinesOf(incoming).find((candidate) => candidate.sku === sku);
  if (!line) return issue;
  return `${issue}. ${incoming!.data.po_number} was shipped short: ${line.shipped} of ${line.ordered} ${sku}, reorder the missing ${line.ordered - line.shipped}`;
}
