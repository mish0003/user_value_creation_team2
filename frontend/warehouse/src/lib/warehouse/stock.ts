import { api, GATEWAY_URL } from '#lib/api.js';

// One row of the stock overview as the warehouse API returns it (GET /api/stock)
export type StockRow = {
	sku: string;
	name: string;
	size: string | null;
	colour: string | null;
	unit_price_cents: number;
	quantity_on_hand: number;
	quantity_reserved: number;
	available_quantity: number; // on hand − reserved
	quantity_in_transit: number;
	quantity_hong_kong: number;
	quantity_owned: number; // Middelburg + in transit + Hong Kong (US-WH-03)
	reorder_point: number;
	reorder_quantity: number;
	below_reorder_point: boolean;
	on_product_list: boolean; // false: the web shop does not show or sell this SKU
	low_stock_alert_open: boolean; // true: the control tower was told about this drop (US-WH-07)
	updated_at: string;
};

// One reserved order line as the warehouse API returns it (GET /api/reservations, contracts.md section 5.1)
export type Reservation = {
	reservation_ref: string;
	order_number: string;
	line_number: number;
	sku: string;
	quantity: number;
	status: string; // reserved, picked or released
	updated_at: string;
};

// All reserved lines of one order: one row in the "Orders with reserved stock" table
export type OrderReservations = {
	order_number: string;
	lines: Reservation[];
};

// What the page shows after the "Sent to print" or "Release" button
export type SentToPrintOutcome = {
	kind: 'success' | 'warning' | 'error';
	message: string;
};

export type ReleaseOutcome = SentToPrintOutcome;

export type StockCorrectionOutcome = SentToPrintOutcome;

// The answer of a stock correction (POST /api/stock/corrections, US-WH-15)
export type StockCorrectionAnswer = {
	stock: StockRow; // the corrected row, the same as in the stock overview
	previous_quantity_on_hand: number;
	quantity_change: number; // e.g. -22 when 30 became 8
	low_stock_message_sent: boolean; // true: the control tower got the low-stock message (US-WH-07)
	low_stock_resolved_sent?: boolean; // true: the stock is back and the control tower closed its low-stock alert
	warning: string | null; // set when the stock was corrected, but the control tower or the check failed
};

// The full stock picture. Goes through the API gateway: /warehouse/... -> warehouse service.
export async function loadStock(): Promise<StockRow[]> {
	const body = await api('/warehouse/api/stock');
	return body.data.stock;
}

// All reservations, grouped per order, with the orders that still need to be picked first (US-WH-13)
export async function loadOrders(): Promise<OrderReservations[]> {
	const body = await api('/warehouse/api/reservations');
	return sortForPicking(groupByOrder(body.data.reservations));
}

// The label in the Status column of the stock overview (US-WH-02): low SKUs say 'Below reorder point'
export function stockStatusLabel(row: StockRow): string {
	return row.below_reorder_point ? 'Below reorder point' : '';
}

// Shown next to 'Below reorder point' (US-WH-07): whether the control tower already got the low-stock message
export function lowStockAlertText(row: StockRow): string {
	return row.low_stock_alert_open ? 'Control tower alerted' : '';
}

// Puts the lines of the same order together, keeping the order of the API
export function groupByOrder(reservations: Reservation[]): OrderReservations[] {
	const orders = new Map<string, Reservation[]>();
	for (const line of reservations) {
		orders.set(line.order_number, [...(orders.get(line.order_number) ?? []), line]);
	}
	return [...orders].map(([order_number, lines]) => ({
		order_number,
		lines: [...lines].sort((a, b) => a.line_number - b.line_number),
	}));
}

// The button is only useful while at least one line of the order is still reserved
export function canSendToPrint(order: OrderReservations): boolean {
	return order.lines.some((line) => line.status === 'reserved');
}

// Only a line that is still reserved can be released; picked blanks have already left for printing (US-WH-06)
export function canRelease(line: Reservation): boolean {
	return line.status === 'reserved';
}

// The question asked before "Sent to print" (US-WH-10): lists the reserved lines whose blanks will leave the warehouse
export function pickConfirmationText(order: OrderReservations): string {
	const lines = order.lines
		.filter((line) => line.status === 'reserved')
		.map((line) => `${line.quantity} × ${line.sku}`)
		.join(', ');
	return `Confirm the pick for ${order.order_number}: ${lines} leave the warehouse for printing. This cannot be undone.`;
}

// Order of the "Orders with reserved stock" table (US-WH-13):
// 1. orders still to pick (reserved), oldest first, so the order that waited longest is picked first;
// 2. orders already sent to print (picked), newest first;
// 3. released (cancelled) orders at the bottom, newest first.
// Order numbers count up (ORD-2026-000101, -000102, ...), so a lower number is an older order.
export function sortForPicking(orders: OrderReservations[]): OrderReservations[] {
	const rank: Record<string, number> = { reserved: 0, picked: 1, released: 2 };
	return [...orders].sort((a, b) => {
		const statusA = orderStatus(a);
		const statusB = orderStatus(b);
		if (statusA !== statusB) return rank[statusA] - rank[statusB];
		const oldestFirst = a.order_number.localeCompare(b.order_number);
		return statusA === 'reserved' ? oldestFirst : -oldestFirst;
	});
}

// The status text in the orders table, in the words a warehouse employee uses (US-WH-13)
export function orderStatusLabel(order: OrderReservations): string {
	const labels: Record<string, string> = { reserved: 'To pick', picked: 'Sent to print', released: 'Released' };
	return labels[orderStatus(order)];
}

// Status of the whole order: reserved while a line still waits, otherwise picked or released
export function orderStatus(order: OrderReservations): string {
	if (canSendToPrint(order)) return 'reserved';
	return order.lines.some((line) => line.status === 'picked') ? 'picked' : 'released';
}

// Prices are whole euro cents (contracts.md, section 2): 1295 -> € 12,95
export function formatPrice(cents: number): string {
	return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format(cents / 100);
}

// The "Sent to print" button (T17): picks the blanks, books DHL to bring them to printing and tells the control tower.
// DHL tells printing the blanks are ready once it has delivered them.
// We use fetch here instead of api(), because we need the error message from the answer body.
// operatorName is optional: the warehouse has no login, so the user types a name for the stock movement.
export async function sendToPrint(orderNumber: string, operatorName: string): Promise<SentToPrintOutcome> {
	const name = operatorName.trim();
	const response = await fetch(`${GATEWAY_URL}/warehouse/api/orders/${orderNumber}/sent-to-print`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ data: name ? { operator_id: name } : {} }),
	});
	const body = await response.json().catch(() => null);

	if (!response.ok) {
		// e.g. 409 DUPLICATE (already sent to print) or 404 NOT_FOUND
		const message = body?.error?.message ?? `${response.status} ${response.statusText}`;
		return { kind: 'error', message };
	}

	if (body.data.warning) {
		// The blanks are picked, but DHL or the control tower was not reachable
		return { kind: 'warning', message: body.data.warning };
	}
	const shipment = body.data.dhl_shipment_id ? ` (${body.data.dhl_shipment_id})` : '';
	return {
		kind: 'success',
		message: `Order ${orderNumber} sent to print: DHL is booked to bring the blanks to printing${shipment}, and the control tower is told.`,
	};
}

// The "Release" button (US-WH-06): gives the stock of one reserved line back, e.g. when an order is cancelled.
// Uses the reservation reference (DELETE /api/reservations/{reservation_ref}, contracts.md section 5.1).
// We use fetch here instead of api(), because we need the error message from the answer body.
export async function releaseReservation(line: Reservation): Promise<ReleaseOutcome> {
	const response = await fetch(`${GATEWAY_URL}/warehouse/api/reservations/${line.reservation_ref}`, {
		method: 'DELETE',
	});

	if (!response.ok) {
		// e.g. 409 INVALID_STATUS (already sent to print) or 404 NOT_FOUND
		const body = await response.json().catch(() => null);
		const message = body?.error?.message ?? `${response.status} ${response.statusText}`;
		return { kind: 'error', message };
	}

	return {
		kind: 'success',
		message: `${line.reservation_ref} released: ${line.quantity} × ${line.sku} is available again.`,
	};
}

// Shows the change with its sign, e.g. -22 -> "−22", 12 -> "+12", 0 -> "no change"
export function formatChange(change: number): string {
	if (change === 0) return 'no change';
	return change > 0 ? `+${change}` : `−${-change}`;
}

// Puts the corrected row in place of the old one, so the overview shows the new quantity at once (US-WH-15)
export function replaceStockRow(stock: StockRow[], row: StockRow): StockRow[] {
	return stock.map((current) => (current.sku === row.sku ? row : current));
}

// The text shown after a stock correction (US-WH-15): the new quantity, and whether the control tower was told
export function correctionOutcome(answer: StockCorrectionAnswer): StockCorrectionOutcome {
	const { stock } = answer;
	const summary =
		`${stock.sku} corrected from ${answer.previous_quantity_on_hand} to ${stock.quantity_on_hand} in Middelburg ` +
		`(${formatChange(answer.quantity_change)}); ${stock.available_quantity} available.`;

	if (answer.warning) return { kind: 'warning', message: `${summary} ${answer.warning}.` };
	if (answer.low_stock_message_sent) {
		return {
			kind: 'success',
			message: `${summary} Below the reorder point: the low-stock message was sent to the control tower.`,
		};
	}
	if (answer.low_stock_resolved_sent) {
		return { kind: 'success', message: `${summary} Back at the reorder point: the control tower's low-stock alert is closed.` };
	}
	if (stock.below_reorder_point && stock.low_stock_alert_open) {
		return { kind: 'success', message: `${summary} Still below the reorder point; the control tower was already told.` };
	}
	return { kind: 'success', message: summary };
}

// The "Save correction" button (US-WH-15): sets the stock on hand of one SKU to the counted quantity.
// We use fetch here instead of api(), because we need the error message from the answer body.
// operatorName is optional: the warehouse has no login, so the user types a name for the stock movement.
export async function correctStock(
	sku: string,
	quantityOnHand: number,
	operatorName: string
): Promise<{ outcome: StockCorrectionOutcome; row: StockRow | null }> {
	const name = operatorName.trim();
	const response = await fetch(`${GATEWAY_URL}/warehouse/api/stock/corrections`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			data: { sku, quantity_on_hand: quantityOnHand, ...(name ? { operator_id: name } : {}) },
		}),
	});
	const body = await response.json().catch(() => null);

	if (!response.ok) {
		// e.g. 409 INSUFFICIENT_STOCK (below the reserved stock) or 400 VALIDATION_ERROR
		const message = body?.error?.message ?? `${response.status} ${response.statusText}`;
		return { outcome: { kind: 'error', message }, row: null };
	}

	return { outcome: correctionOutcome(body.data), row: body.data.stock };
}
