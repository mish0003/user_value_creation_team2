import { GATEWAY_URL } from '#lib/api.js';
import type { PurchaseOrderDetail, Shipment } from './purchaseOrders.js';

// The demo customs hold (US-HK-09) and its release (US-HK-10) on the detail page.
// Requirement HK-04: "A customs hold can be emulated with location and expected release date, and is pushed to the control tower."

// What the supplier types in for a hold
export type CustomsHoldInput = {
	customs_location: string;
	// YYYY-MM-DD, today or later
	expected_release_date: string;
};

// What the page shows after Place on hold or Release, and the purchase order as it is now
export type CustomsOutcome = {
	kind: 'success' | 'warning' | 'error';
	message: string;
	// The updated purchase order with its shipments; missing when nothing was changed
	purchaseOrder?: PurchaseOrderDetail;
};

// Today in UTC, e.g. '2026-12-08': the earliest release date the date field allows.
// UTC, because the Hong Kong service checks "not in the past" in UTC too.
export function todayUtc(now: Date = new Date()): string {
	return now.toISOString().slice(0, 10);
}

// The service holds or releases the newest shipment; only that one gets the buttons
export function canPlaceHold(shipment: Shipment, index: number): boolean {
	return index === 0 && shipment.status === 'in_transit';
}

export function canRelease(shipment: Shipment, index: number): boolean {
	return index === 0 && shipment.status === 'in_customs';
}

// Sends Place on hold or Release for one purchase order.
// We use fetch here instead of api(), because we need the error message from the answer body.
async function postCustoms(
	poNumber: string,
	path: 'customs-hold' | 'customs-release',
	body: CustomsHoldInput | undefined,
	request: typeof fetch,
	successMessage: (shipment: Shipment) => string
): Promise<CustomsOutcome> {
	let response: Response;
	try {
		response = await request(`${GATEWAY_URL}/hongkong/api/purchase-orders/${encodeURIComponent(poNumber)}/${path}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body)
		});
	} catch {
		return { kind: 'error', message: `The Hong Kong service could not be reached. Is the API gateway running on ${GATEWAY_URL}?` };
	}
	const answer = await response.json().catch(() => null);

	if (!response.ok) {
		// 400: the field message, e.g. "expected_release_date cannot be in the past"; 409: e.g. "Shipment ASN-000044 is already held in customs"
		const message = answer?.error?.details?.[0]?.message ?? answer?.error?.message ?? `${response.status} ${response.statusText}`;
		return { kind: 'error', message };
	}

	const purchaseOrder: PurchaseOrderDetail = answer.data.purchase_order;
	if (!answer.data.control_tower_notified) {
		// The change is saved, but the control tower was down
		return { kind: 'warning', message: answer.data.warning, purchaseOrder };
	}
	return { kind: 'success', message: successMessage(purchaseOrder.shipments[0]), purchaseOrder };
}

// The Place on customs hold button (US-HK-09)
export function placeCustomsHold(poNumber: string, input: CustomsHoldInput, request: typeof fetch = fetch) {
	return postCustoms(
		poNumber,
		'customs-hold',
		input,
		request,
		(shipment) =>
			`${shipment.asn_number} is held in customs at ${shipment.customs_location}, expected release ${shipment.expected_release_date}. The control tower was told.`
	);
}

// The Release from customs button (US-HK-10)
export function releaseFromCustoms(poNumber: string, request: typeof fetch = fetch) {
	return postCustoms(
		poNumber,
		'customs-release',
		undefined,
		request,
		(shipment) => `${shipment.asn_number} is released from customs and back in transit. The control tower was told.`
	);
}
