import { api, GATEWAY_URL } from '#lib/api.js';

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
	// Whether the control tower got the dispatch notice; null while the purchase order is not dispatched
	dispatch_notice_sent: boolean | null;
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

// How often the list reloads, so a purchase order the warehouse sends shows up without reloading the page (US-HK-02)
export const REFRESH_INTERVAL_MS = 5000;

// The status as the supplier reads it (US-HK-03). The page colours it per status:
// received = still to dispatch, dispatched = done (Sprint 2 demo Q&A: colours show the happy flow at a glance).
const STATUS_LABELS: Record<string, string> = {
	received: 'Received – to dispatch',
	dispatched: 'Dispatched'
};

export function statusLabel(status: string): string {
	return STATUS_LABELS[status] ?? status;
}

// The day a purchase order came in, e.g. '2026-11-27T02:00:00.000Z' -> '2026-11-27'
export function receivedDate(purchaseOrder: PurchaseOrder): string {
	return purchaseOrder.received_at.slice(0, 10);
}

// What the page shows after Dispatch or Resend
export type DispatchOutcome = {
	kind: 'success' | 'warning' | 'error';
	message: string;
};

// Sends Dispatch or Resend for one purchase order.
// We use fetch here instead of api(), because we need the error message from the answer body.
async function postDispatch(
	purchaseOrder: PurchaseOrder,
	path: 'dispatch' | 'dispatch-notice',
	request: typeof fetch
): Promise<DispatchOutcome> {
	let response: Response;
	try {
		response = await request(`${GATEWAY_URL}/hongkong/api/purchase-orders/${purchaseOrder.po_number}/${path}`, {
			method: 'POST'
		});
	} catch {
		return { kind: 'error', message: `The Hong Kong service could not be reached. Is the API gateway running on ${GATEWAY_URL}?` };
	}
	const body = await response.json().catch(() => null);

	if (!response.ok) {
		// e.g. 409 DUPLICATE: already dispatched
		return { kind: 'error', message: body?.error?.message ?? `${response.status} ${response.statusText}` };
	}
	if (!body.data.control_tower_notified || body.data.dhl_booked === false) {
		// The purchase order is dispatched, but the control tower or DHL was not reachable: the page shows why
		return { kind: 'warning', message: body.data.warning };
	}
	// After Dispatch, DHL booked the transport to the warehouse (leg hk_to_warehouse)
	const dhl = body.data.dhl_shipment_id ? ` DHL transport ${body.data.dhl_shipment_id} is booked.` : '';
	return {
		kind: 'success',
		message: `${purchaseOrder.po_number} is dispatched (ETA warehouse ${body.data.purchase_order.eta}). The control tower was told.${dhl}`
	};
}

// The Dispatch button (HK-03, T20): ships every line in full and tells the control tower
export function dispatchPurchaseOrder(purchaseOrder: PurchaseOrder, request: typeof fetch = fetch) {
	return postDispatch(purchaseOrder, 'dispatch', request);
}

// The Resend button: sends the dispatch notice again when the control tower was down
export function resendDispatchNotice(purchaseOrder: PurchaseOrder, request: typeof fetch = fetch) {
	return postDispatch(purchaseOrder, 'dispatch-notice', request);
}
