// Business rules for the contents of an order (US-WS-04).

export interface RequestedLine {
  sku: string;
  quantity: number;
}

// Order lines are numbered from 1 in the order the customer added them (contracts.md, section 2)
export function numberLines<T extends RequestedLine>(lines: T[]): (T & { line_number: number })[] {
  return lines.map((line, index) => ({ ...line, line_number: index + 1 }));
}

// The same product can be on several lines (e.g. two mugs with a different photo), so stock is counted per SKU
export function totalQuantityBySku(lines: RequestedLine[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const line of lines) {
    totals.set(line.sku, (totals.get(line.sku) ?? 0) + line.quantity);
  }
  return totals;
}
