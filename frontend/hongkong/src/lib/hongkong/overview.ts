import { totalQuantity, type PurchaseOrder } from './purchaseOrders.js';

// The numbers at the top of the purchase order list, so the supplier sees at a glance what is still to do
export type PurchaseOrderSummary = {
	// Purchase orders with at least one unit still to send: received, or partially dispatched (US-HK-11)
	toDispatch: number;
	// Units ordered in those purchase orders
	toDispatchUnits: number;
	dispatched: number;
	// Units ordered over all purchase orders
	totalUnits: number;
};

const STILL_TO_DISPATCH = new Set(['received', 'partially_dispatched']);

export function summarizePurchaseOrders(purchaseOrders: PurchaseOrder[]): PurchaseOrderSummary {
	const open = purchaseOrders.filter((purchaseOrder) => STILL_TO_DISPATCH.has(purchaseOrder.status));
	return {
		toDispatch: open.length,
		toDispatchUnits: open.reduce((sum, purchaseOrder) => sum + totalQuantity(purchaseOrder), 0),
		dispatched: purchaseOrders.filter((purchaseOrder) => purchaseOrder.status === 'dispatched').length,
		totalUnits: purchaseOrders.reduce((sum, purchaseOrder) => sum + totalQuantity(purchaseOrder), 0)
	};
}

// "1 purchase order", "2 purchase orders"
export function countLabel(count: number, word: string): string {
	return `${count} ${word}${count === 1 ? '' : 's'}`;
}
