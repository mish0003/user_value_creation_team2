// Business rules for the contents of an order (US-WS-04, US-WS-08).
// There is no maximum quantity: every customer can order as much as the warehouse has in stock (US-WS-06).

export interface RequestedLine {
  sku: string;
  quantity: number;
  // Personalisation (US-WS-05): the name of an uploaded photo and/or a text. Both are optional.
  photo_file?: string | null;
  text?: string | null;
}

export interface NumberedLine extends RequestedLine {
  line_number: number;
}

// One product that cannot be delivered in the requested amount (contracts.md, section 2, INSUFFICIENT_STOCK details)
export interface Shortfall {
  sku: string;
  requested: number;
  available: number;
}

// Order lines are numbered from 1 in the order the customer added them (contracts.md, section 2)
export function numberLines<T extends RequestedLine>(lines: T[]): (T & { line_number: number })[] {
  return lines.map((line, index) => ({ ...line, line_number: index + 1 }));
}

// The same product can be on several lines (e.g. two mugs with a different photo), so stock is checked per SKU
export function totalQuantityBySku(lines: RequestedLine[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const line of lines) {
    totals.set(line.sku, (totals.get(line.sku) ?? 0) + line.quantity);
  }
  return totals;
}

// US-WS-08: the products for which more is requested than is available. Empty when the whole order can be delivered.
export function findShortfalls(lines: RequestedLine[], availableBySku: Map<string, number>): Shortfall[] {
  const shortfalls: Shortfall[] = [];
  for (const [sku, requested] of totalQuantityBySku(lines)) {
    const available = availableBySku.get(sku) ?? 0;
    if (requested > available) {
      shortfalls.push({ sku, requested, available });
    }
  }
  return shortfalls;
}
