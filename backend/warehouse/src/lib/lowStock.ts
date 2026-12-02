import { isBelowReorderPoint } from './stock.js';

// What to do with the low-stock alert of one SKU after its stock changed (WH-05, US-WH-07)
export type LowStockAction = 'open_alert' | 'resolve_alert' | 'none';

// Business rule: the control tower hears about a SKU once per drop below its reorder point, not after every order.
// - below the reorder point and no open alert yet  -> open an alert and send the low_stock message
// - below the reorder point and already an alert   -> nothing (already reported)
// - back at or above the reorder point with an alert -> resolve it, so the next drop is reported again
// - at or above the reorder point without an alert  -> nothing
export function decideLowStockAction(availableQuantity: number, reorderPoint: number, hasOpenAlert: boolean): LowStockAction {
  const below = isBelowReorderPoint(availableQuantity, reorderPoint);
  if (below && !hasOpenAlert) return 'open_alert';
  if (!below && hasOpenAlert) return 'resolve_alert';
  return 'none';
}

// The text stored with the alert, e.g. "Available stock of SKU02LW (19) is below its reorder point (20)"
export function lowStockMessage(sku: string, availableQuantity: number, reorderPoint: number): string {
  return `Available stock of ${sku} (${availableQuantity}) is below its reorder point (${reorderPoint})`;
}
