import { GATEWAY_URL } from '#lib/api.js';
import type { SentToPrintOutcome } from './stock.js';

// US-WH-11: a returned product is put back on the shelf (sellable) or written off
export type ReturnCondition = 'SELLABLE' | 'WRITTEN_OFF';

export const RETURN_CONDITION_LABELS: Record<ReturnCondition, string> = {
	SELLABLE: 'Sellable',
	WRITTEN_OFF: 'Written off'
};

// One order line and what came back of it (GET /api/orders/{order_number}/returns)
export type ReturnLine = {
	line_number: number;
	sku: string;
	status: string; // reserved, picked or released; only picked lines can come back
	quantity_shipped: number;
	quantity_returned: number;
	returnable_quantity: number;
};

// One line of the returns form: how many came back now and in what condition
export type ReturnFormLine = ReturnLine & {
	quantity: number | null; // null while the field is empty
	condition: ReturnCondition;
};

export type ReturnOutcome = SentToPrintOutcome;

// The error from the warehouse, or the HTTP status when the answer has no error message
async function errorMessage(response: Response): Promise<string> {
	const body = await response.json().catch(() => null);
	return body?.error?.message ?? `${response.status} ${response.statusText}`;
}

// The lines of an order with what can still come back.
// fetch instead of api(), because a 404 ("no reservations") should show as a message, not as a crash.
export async function loadReturnLines(orderNumber: string): Promise<{ lines: ReturnLine[] } | { error: string }> {
	const response = await fetch(`${GATEWAY_URL}/warehouse/api/orders/${encodeURIComponent(orderNumber)}/returns`);
	if (!response.ok) return { error: await errorMessage(response) };
	const body = await response.json();
	return { lines: body.data.lines };
}

// The form lines: every line starts at 0 returned and Sellable
export function returnFormLines(lines: ReturnLine[]): ReturnFormLine[] {
	return lines.map((line) => ({ ...line, quantity: 0, condition: 'SELLABLE' }));
}

// The text next to a line that cannot come back
export function notReturnableReason(line: ReturnLine): string | null {
	if (line.status !== 'picked') return 'Never shipped';
	if (line.returnable_quantity === 0) return 'Everything already returned';
	return null;
}

// Checks the form before sending. Returns the error to show, or null when it is fine.
export function returnLinesError(lines: ReturnFormLine[]): string | null {
	for (const line of lines) {
		const quantity = line.quantity ?? 0;
		if (!Number.isInteger(quantity) || quantity < 0) {
			return `The returned quantity of ${line.sku} must be a whole number of 0 or more.`;
		}
		if (quantity > line.returnable_quantity) {
			return `Only ${line.returnable_quantity} of ${line.sku} (line ${line.line_number}) can still be returned.`;
		}
	}
	if (lines.every((line) => (line.quantity ?? 0) === 0)) return 'Enter how many came back for at least one line.';
	return null;
}

// The text after the returns are registered
export function returnOutcomeMessage(orderNumber: string, lines: ReturnFormLine[]): string {
	const returned = lines.filter((line) => (line.quantity ?? 0) > 0);
	const parts = returned.map((line) => `${line.quantity} × ${line.sku} ${RETURN_CONDITION_LABELS[line.condition].toLowerCase()}`);
	const sellable = returned.some((line) => line.condition === 'SELLABLE');
	const end = sellable ? ' Sellable products are back in the available stock.' : '';
	return `Returns for ${orderNumber} registered: ${parts.join(', ')}.${end}`;
}

// The "Register return" button (US-WH-11): sends only the lines of which something came back
export async function registerReturns(orderNumber: string, lines: ReturnFormLine[], operatorName: string): Promise<ReturnOutcome> {
	const name = operatorName.trim();
	const response = await fetch(`${GATEWAY_URL}/warehouse/api/orders/${encodeURIComponent(orderNumber)}/returns`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			data: {
				lines: lines
					.filter((line) => (line.quantity ?? 0) > 0)
					.map((line) => ({ line_number: line.line_number, quantity: line.quantity, condition: line.condition })),
				...(name ? { operator_id: name } : {})
			}
		})
	});

	if (!response.ok) return { kind: 'error', message: await errorMessage(response) };
	return { kind: 'success', message: returnOutcomeMessage(orderNumber, lines) };
}
