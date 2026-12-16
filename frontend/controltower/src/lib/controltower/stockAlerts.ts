// US-HK-11: a replenishment shipped short by Hong Kong
import { withShortShipment } from './shortShipments';
import type { ControlTowerEvent } from './alerts';
import type { Urgency } from './orderAlerts';
import { describeCustomsHold, openCustomsHolds } from './customsHolds';

// US-CT-03: one low-stock alert with a reorder task per SKU.
// The warehouse's low_stock event opens it; a later goods_received with a line for that SKU closes it.
// A new low_stock after the receipt opens it again.
export interface StockAlert {
  sku: string;
  issue: string;
  urgency: Urgency;
  responsible_party: string;
  next_action: string;
  opened_at: string; // meta.sent_at of the low_stock event
  incoming_po_number: string | null; // a Hong Kong purchase order with this SKU that is on its way
}

function sentAt(event: ControlTowerEvent): number {
  return Date.parse(event.meta.sent_at);
}

function skusOf(event: ControlTowerEvent): string[] {
  const lines = Array.isArray(event.data?.lines) ? (event.data.lines as { sku?: unknown }[]) : [];
  return lines.map((line) => line.sku).filter((sku): sku is string => typeof sku === 'string');
}

function numberOr(value: unknown, fallback: string): string {
  return typeof value === 'number' ? String(value) : fallback;
}

export function buildStockAlerts(events: ControlTowerEvent[]): StockAlert[] {
  const ofType = (type: string) => events.filter((event) => event.meta?.message_type === type);
  const receipts = ofType('goods_received');
  const receivedPoNumbers = new Set(receipts.map((receipt) => receipt.data.po_number));

  // Only the newest low_stock per SKU counts
  const latestLowStock = new Map<string, ControlTowerEvent>();
  for (const event of ofType('low_stock')) {
    const sku = event.data.sku;
    if (typeof sku !== 'string') continue;
    const previous = latestLowStock.get(sku);
    if (!previous || sentAt(event) > sentAt(previous)) latestLowStock.set(sku, event);
  }

  const alerts: StockAlert[] = [];
  for (const [sku, lowStock] of latestLowStock) {
    const closed = receipts.some((receipt) => sentAt(receipt) > sentAt(lowStock) && skusOf(receipt).includes(sku))
      // The warehouse's stock is back at or above the reorder point without a goods receipt (e.g. a stock correction)
      || ofType('low_stock_resolved').some((resolved) => resolved.data.sku === sku && sentAt(resolved) > sentAt(lowStock));
    if (closed) continue;

    // Hong Kong already dispatched this SKU and the warehouse has not received it yet: the earliest ETA comes first
    const incoming = ofType('po_dispatched')
      .filter((dispatch) => skusOf(dispatch).includes(sku) && !receivedPoNumbers.has(dispatch.data.po_number))
      .sort((a, b) => String(a.data.eta).localeCompare(String(b.data.eta)))[0];
    const incomingPoNumber = typeof incoming?.data.po_number === 'string' ? incoming.data.po_number : null;
    const incomingEta = typeof incoming?.data.eta === 'string' ? incoming.data.eta.slice(0, 10) : 'unknown';

    const available = lowStock.data.available_quantity;
    // reorder_quantity is optional in low_stock; without it the task names only the SKU
    const reorderQuantity = lowStock.data.reorder_quantity;
    const toOrder = typeof reorderQuantity === 'number' ? `${reorderQuantity} × ${sku}` : sku;
    // US-CT-05: the replenishment is stuck in customs, so the ETA is not reliable any more
    const heldInCustoms = openCustomsHolds(events).find((hold) => hold.po_number === incomingPoNumber);
    const nextAction = heldInCustoms
      ? `Follow up with the Hong Kong supplier: ${describeCustomsHold(heldInCustoms)}`
      : incomingPoNumber
        ? `Register the goods receipt of ${incomingPoNumber} when it arrives (ETA ${incomingEta})`
        : `Reorder task: order ${toOrder} from the Hong Kong supplier`;

    alerts.push({
      sku,
      issue: withShortShipment(`Low stock: ${numberOr(available, 'unknown')} available, reorder point ${numberOr(lowStock.data.reorder_point, 'unknown')}`, incoming, sku),
      // Nothing left to sell is more urgent than stock that is only below the reorder point
      urgency: available === 0 ? 'High' : 'Medium',
      responsible_party: 'Warehouse',
      next_action: nextAction,
      opened_at: lowStock.meta.sent_at,
      incoming_po_number: incomingPoNumber,
    });
  }

  // Most urgent first, then the alert that is open longest
  const rank: Record<Urgency, number> = { High: 0, Medium: 1, Low: 2, 'Urgency not set': 3 };
  return alerts.sort((a, b) => rank[a.urgency] - rank[b.urgency] || Date.parse(a.opened_at) - Date.parse(b.opened_at));
}
