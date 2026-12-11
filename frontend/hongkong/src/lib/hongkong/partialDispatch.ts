import { GATEWAY_URL } from '#lib/api.js';
import type { PurchaseOrder, PurchaseOrderLine } from './purchaseOrders.js';

// Demo "dispatch fewer units than ordered" (US-HK-11), requirement HK-06 (a demo problem trigger).
// The purchase order is dispatched in one shipment with fewer units on one or more lines; the missing units do not
// follow later. The control tower gets ordered_quantity on each short line and shows the shortfall.

// What the supplier enters: the units to ship per line number
export type ShipQuantities = Record<number, number | null>;

// The form starts with every line in full
export function fullQuantities(purchaseOrder: PurchaseOrder): ShipQuantities {
	return Object.fromEntries(purchaseOrder.lines.map((line) => [line.line_number, line.quantity]));
}

// Why the entered quantity of a line cannot be shipped, or null when it is fine (the service checks the same)
export function quantityError(line: PurchaseOrderLine, value: number | null | undefined): string | null {
	if (value === null || value === undefined || !Number.isInteger(value) || value < 1 || value > line.quantity) {
		return `Ship 1 to ${line.quantity} units`;
	}
	return null;
}

// The lines that would ship fewer units than ordered, with the number of missing units
export function shortLines(purchaseOrder: PurchaseOrder, quantities: ShipQuantities) {
	return purchaseOrder.lines
		.map((line) => ({ ...line, shipped: quantities[line.line_number] ?? line.quantity }))
		.filter((line) => line.shipped < line.quantity)
		.map((line) => ({ line_number: line.line_number, sku: line.sku, ordered: line.quantity, shipped: line.shipped, missing: line.quantity - line.shipped }));
}

// e.g. 'SKU01SB 60 of 100 (40 missing)'
export function describeShortLines(lines: ReturnType<typeof shortLines>): string {
	return lines.map((line) => `${line.sku} ${line.shipped} of ${line.ordered} (${line.missing} missing)`).join(', ');
}

export type PartialDispatchOutcome = {
	kind: 'success' | 'warning' | 'error';
	message: string;
};

// The "Dispatch these quantities" button. Only lines with fewer units are sent; the others ship in full.
// We use fetch here instead of api(), because we need the error message from the answer body.
export async function dispatchFewerUnits(
	purchaseOrder: PurchaseOrder,
	quantities: ShipQuantities,
	request: typeof fetch = fetch
): Promise<PartialDispatchOutcome> {
	const short = shortLines(purchaseOrder, quantities);
	let response: Response;
	try {
		response = await request(`${GATEWAY_URL}/hongkong/api/purchase-orders/${encodeURIComponent(purchaseOrder.po_number)}/dispatch`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(
				short.length > 0 ? { lines: short.map((line) => ({ line_number: line.line_number, quantity: line.shipped })) } : {}
			)
		});
	} catch {
		return { kind: 'error', message: `The Hong Kong service could not be reached. Is the API gateway running on ${GATEWAY_URL}?` };
	}
	const body = await response.json().catch(() => null);

	if (!response.ok) {
		// 400: e.g. "Line 2 (SKU01SB): ship 1 to 100 units"; 409: already dispatched
		return { kind: 'error', message: body?.error?.details?.[0]?.message ?? body?.error?.message ?? `${response.status} ${response.statusText}` };
	}
	if (!body.data.control_tower_notified) {
		return { kind: 'warning', message: body.data.warning };
	}
	const what = short.length > 0 ? `with fewer units: ${describeShortLines(short)}` : 'in full';
	return {
		kind: 'success',
		message: `${purchaseOrder.po_number} is dispatched ${what} (ETA warehouse ${body.data.purchase_order.eta}). The control tower was told.`
	};
}
