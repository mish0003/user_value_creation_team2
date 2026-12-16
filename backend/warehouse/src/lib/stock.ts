// Business rules for stock (warehouse ERD, "Rules" in the legend).

// Available to promise = quantity on hand − quantity reserved.
// It is calculated, not stored, and returned by the API as available_quantity.
// Stock in transit or still in Hong Kong is not available: the customer can only get what is in Middelburg.
export function calculateAvailableQuantity(quantityOnHand: number, quantityReserved: number): number {
  // Never below 0, even if the stored numbers are wrong
  return Math.max(quantityOnHand - quantityReserved, 0);
}

// Quantity owned = all stock Gifts-4-U owns, wherever it is (WH-02, US-WH-03):
// on hand in Middelburg + in transit from Hong Kong + ordered and still at the supplier in Hong Kong.
// Reserved stock is still owned (it is on hand), so it is not subtracted here.
export function calculateQuantityOwned(quantityOnHand: number, quantityInTransit: number, quantityHongKong: number): number {
  return quantityOnHand + quantityInTransit + quantityHongKong;
}

// Shortfall = how many of the requested units are missing (WH-03, US-WH-04).
// 0 when there is enough stock; never below 0, so a surplus is not reported as a negative shortfall.
export function calculateShortfall(requestedQuantity: number, availableQuantity: number): number {
  return Math.max(requestedQuantity - availableQuantity, 0);
}

// A SKU needs re-ordering when its available stock is below the re-order point (WH-06)
export function isBelowReorderPoint(availableQuantity: number, reorderPoint: number): boolean {
  return availableQuantity < reorderPoint;
}

export interface RequestedLine {
  sku: string;
  quantity: number;
}

export interface Shortage {
  sku: string;
  requested: number; // total of all order lines with this SKU
  available: number;
}

// No split orders: an order is accepted only if there is enough stock for every line.
// Lines with the same SKU are added together first: two lines of 5 and 1 mugs need 6 mugs.
// Returns one shortage per SKU that is short; an empty list means the whole order fits.
export function findShortages(lines: RequestedLine[], availableBySku: Map<string, number>): Shortage[] {
  const requestedBySku = new Map<string, number>();
  for (const line of lines) {
    requestedBySku.set(line.sku, (requestedBySku.get(line.sku) ?? 0) + line.quantity);
  }

  const shortages: Shortage[] = [];
  for (const [sku, requested] of requestedBySku) {
    const available = availableBySku.get(sku) ?? 0;
    if (requested > available) {
      shortages.push({ sku, requested, available });
    }
  }
  return shortages;
}
