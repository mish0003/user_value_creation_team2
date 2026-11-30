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
	asn_number: string | null;
	dispatch_notice_sent: boolean | null;
	lines: PurchaseOrderLine[];
	received_at: string;
	updated_at: string;
};

// What the page shows after "Dispatch" or "Resend dispatch notice"
export type DispatchOutcome = {
	kind: 'success' | 'warning' | 'error';
	message: string;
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

// Today as YYYY-MM-DD, the earliest ETA the date field allows (BR4)
export function todayIsoDate(now: Date = new Date()): string {
	return now.toISOString().slice(0, 10);
}

// BR4: an ETA is required and not before today
export function isEtaAllowed(eta: string, now: Date = new Date()): boolean {
	return /^\d{4}-\d{2}-\d{2}$/.test(eta) && eta >= todayIsoDate(now);
}

// BR1: only a received purchase order can be dispatched
export function canDispatch(purchaseOrder: PurchaseOrder): boolean {
	return purchaseOrder.status === 'received';
}

// E3: the shipment is saved, but the control tower did not receive po_dispatched yet
export function needsNoticeResend(purchaseOrder: PurchaseOrder): boolean {
	return purchaseOrder.status === 'dispatched' && purchaseOrder.dispatch_notice_sent === false;
}

// Sends a POST to the Hong Kong service and turns the answer into a message for the page.
// We use fetch here instead of api(), because we need the error message from the answer body.
async function postAndDescribe(path: string, body: object | undefined, successMessage: (data: any) => string): Promise<DispatchOutcome> {
	const response = await fetch(`${GATEWAY_URL}/hongkong/api/purchase-orders${path}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: body ? JSON.stringify(body) : undefined
	}).catch(() => null);

	if (!response) {
		return { kind: 'error', message: `The Hong Kong service could not be reached. Is the API gateway running on ${GATEWAY_URL}?` };
	}

	const answer = await response.json().catch(() => null);
	if (!response.ok) {
		// e.g. 400 VALIDATION_ERROR (wrong ETA) or 409 INVALID_STATUS (already dispatched)
		const message = answer?.error?.message ?? `${response.status} ${response.statusText}`;
		return { kind: 'error', message };
	}

	if (!answer.data.control_tower_notified) {
		// E3 / E4: the shipment is saved, but the control tower was not told
		return { kind: 'warning', message: answer.data.warning };
	}
	return { kind: 'success', message: successMessage(answer.data) };
}

// The "Dispatch" button (T20): saves a shipment with an ASN number and sends po_dispatched to the control tower
export function dispatchPurchaseOrder(purchaseOrder: PurchaseOrder, eta: string): Promise<DispatchOutcome> {
	return postAndDescribe(
		`/${purchaseOrder.po_number}/dispatch`,
		{ eta },
		(data) => `${data.po_number} is dispatched as ${data.asn_number}, ETA at the warehouse ${data.eta}. The control tower has been told.`
	);
}

// The "Resend dispatch notice" button (E3): sends po_dispatched again with its original message_id
export function resendDispatchNotice(purchaseOrder: PurchaseOrder): Promise<DispatchOutcome> {
	return postAndDescribe(
		`/${purchaseOrder.po_number}/dispatch-notice`,
		undefined,
		(data) => `The dispatch notice for ${data.asn_number} has been sent to the control tower.`
	);
}
