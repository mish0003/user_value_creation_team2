import { api, GATEWAY_URL } from '#lib/api.js';
import type { SentToPrintOutcome } from './stock.js';

// One line of a purchase order to Hong Kong (GET /api/purchase-orders)
export type PurchaseOrderLine = {
	line_number: number;
	sku: string;
	requested_quantity: number;
	received_quantity: number | null; // null until the goods arrive
};

// One purchase order to Hong Kong (GET /api/purchase-orders)
export type PurchaseOrder = {
	po_number: string; // e.g. PO-2026-000045
	status: string; // PENDING, SENT_TO_SUPPLIER, IN_TRANSIT or RECEIVED
	trigger_type: string;
	expected_delivery: string | null;
	created_at: string;
	lines: PurchaseOrderLine[];
};

// One line of the goods receipt form: the quantity that arrived, filled in with the ordered quantity
export type ReceiptLine = {
	line_number: number;
	sku: string;
	requested_quantity: number;
	quantity: number | null; // what the warehouse user counted; null while the field is empty
};

// One line of the answer of a goods receipt (POST /api/purchase-orders/{po_number}/receipt)
export type ReceivedLine = {
	line_number: number;
	sku: string;
	requested_quantity: number;
	received_quantity: number;
	quantity_mismatch: boolean;
};

// The answer of a goods receipt
export type GoodsReceiptAnswer = {
	po_number: string;
	received_at: string;
	lines: ReceivedLine[];
	control_tower_notified: boolean;
	warning: string | null; // set when the goods were received, but the control tower was not told
	quantity_mismatches: number; // lines where more or less arrived than was ordered
};

export type GoodsReceiptOutcome = SentToPrintOutcome;

// The purchase orders that are not received yet, for the goods receipt form (US-WH-09).
// Goes through the API gateway: /warehouse/... -> warehouse service.
export async function loadOpenPurchaseOrders(): Promise<PurchaseOrder[]> {
	const body = await api('/warehouse/api/purchase-orders?open=true');
	return body.data.purchase_orders;
}

// The text in the purchase order dropdown, e.g. "PO-2026-000045 – 200 × SKU02LW, 100 × SKU01SB (in transit)".
// "(arrived)" when DHL delivered it at the warehouse and it waits for the goods receipt.
export function purchaseOrderLabel(order: PurchaseOrder): string {
	const lines = order.lines.map((line) => `${line.requested_quantity} × ${line.sku}`).join(', ');
	const labels: Record<string, string> = { IN_TRANSIT: ' (in transit)', ARRIVED: ' (arrived)' };
	const status = labels[order.status] ?? '';
	return `${order.po_number} – ${lines}${status}`;
}

// The form lines for a chosen purchase order, filled in with the ordered quantity, so a full delivery is one click
export function receiptLinesFor(order: PurchaseOrder): ReceiptLine[] {
	return order.lines.map((line) => ({
		line_number: line.line_number,
		sku: line.sku,
		requested_quantity: line.requested_quantity,
		quantity: line.requested_quantity,
	}));
}

// Checks the form before sending: every line needs a whole number of 0 or more, and something has to arrive.
// Returns the error to show, or null when the lines are fine.
export function receiptLinesError(lines: ReceiptLine[]): string | null {
	const wrong = lines.find((line) => line.quantity === null || !Number.isInteger(line.quantity) || line.quantity < 0);
	if (wrong) return `The received quantity of ${wrong.sku} must be a whole number of 0 or more.`;
	if (lines.every((line) => line.quantity === 0)) return 'Enter the quantity that arrived for at least one line.';
	return null;
}

// The text shown after a goods receipt (US-WH-09)
export function receiptOutcome(answer: GoodsReceiptAnswer): GoodsReceiptOutcome {
	const lines = answer.lines.map((line) => `${line.received_quantity} × ${line.sku}`).join(', ');
	let message = `${answer.po_number} received: ${lines} added to the stock in Middelburg.`;
	if (answer.quantity_mismatches > 0) {
		message += ` ${answer.quantity_mismatches} line(s) differ from the order: a quantity mismatch alert was saved.`;
	}

	if (answer.warning) return { kind: 'warning', message: `${message} ${answer.warning}.` };
	return {
		kind: answer.quantity_mismatches > 0 ? 'warning' : 'success',
		message: `${message} The control tower is told.`,
	};
}

// The "Register receipt" button (US-WH-09): books what arrived and tells the control tower (goods_received).
// We use fetch here instead of api(), because we need the error message from the answer body.
// operatorName is optional: the warehouse has no login, so the user types a name for the stock movement.
export async function receiveGoods(poNumber: string, lines: ReceiptLine[], operatorName: string): Promise<GoodsReceiptOutcome> {
	const name = operatorName.trim();
	const response = await fetch(`${GATEWAY_URL}/warehouse/api/purchase-orders/${poNumber}/receipt`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			data: {
				lines: lines.map((line) => ({ line_number: line.line_number, sku: line.sku, quantity: line.quantity })),
				...(name ? { operator_id: name } : {}),
			},
		}),
	});
	const body = await response.json().catch(() => null);

	if (!response.ok) {
		// e.g. 409 DUPLICATE (already received) or 400 VALIDATION_ERROR
		const message = body?.error?.message ?? `${response.status} ${response.statusText}`;
		return { kind: 'error', message };
	}
	return receiptOutcome(body.data);
}
