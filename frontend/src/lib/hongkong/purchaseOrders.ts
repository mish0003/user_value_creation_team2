import { api } from '#lib/api.js';

// One order line as the Hong Kong API returns it (contracts.md, section 2: order line)
export type PurchaseOrderLine = {
	line_number: number;
	sku: string;
	quantity: number;
};

// One purchase order as the Hong Kong API returns it (GET /api/purchase-orders)
export type PurchaseOrder = {
	po_number: string;
	status: string;
	planned_dispatch_date: string;
	eta: string | null;
	lines: PurchaseOrderLine[];
	received_at: string;
	updated_at: string;
};

// All purchase orders, newest first (HK-03). Goes through the API gateway: /hongkong/... -> hongkong service.
export async function loadPurchaseOrders(): Promise<PurchaseOrder[]> {
	const body = await api('/hongkong/api/purchase-orders');
	return body.data.purchase_orders;
}

// Total number of units over all lines, e.g. 300 for 200 mugs + 100 stuffed animals
export function totalQuantity(purchaseOrder: PurchaseOrder): number {
	return purchaseOrder.lines.reduce((sum, line) => sum + line.quantity, 0);
}
