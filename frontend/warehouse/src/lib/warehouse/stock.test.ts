import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	canRelease,
	canSendToPrint,
	formatPrice,
	groupByOrder,
	orderStatus,
	orderStatusLabel,
	sortForPicking,
	pickConfirmationText,
	releaseReservation,
	sendToPrint,
	stockStatusLabel,
	lowStockAlertText,
	type Reservation,
	type StockRow
} from './stock.js';

// One reserved order line; only the fields that matter change per test
function line(orderNumber: string, lineNumber: number, status: string): Reservation {
	return {
		reservation_ref: `RES-00000${lineNumber}`,
		order_number: orderNumber,
		line_number: lineNumber,
		sku: 'SKU02LW',
		quantity: 1,
		status,
		updated_at: '2026-11-29T10:00:00.000Z'
	};
}

describe('groupByOrder', () => {
	it('puts the lines of one order together, sorted by line number', () => {
		const orders = groupByOrder([line('ORD-2026-000102', 2, 'picked'), line('ORD-2026-000102', 1, 'picked')]);

		expect(orders).toHaveLength(1);
		expect(orders[0].lines.map((l) => l.line_number)).toEqual([1, 2]);
	});

	it('keeps the newest-first order of the API', () => {
		const orders = groupByOrder([line('ORD-2026-000103', 1, 'picked'), line('ORD-2026-000101', 1, 'reserved')]);

		expect(orders.map((o) => o.order_number)).toEqual(['ORD-2026-000103', 'ORD-2026-000101']);
	});
});

describe('canSendToPrint and orderStatus', () => {
	it('allows Sent to print while a line is still reserved', () => {
		const [order] = groupByOrder([line('ORD-2026-000101', 1, 'reserved')]);

		expect(canSendToPrint(order)).toBe(true);
		expect(orderStatus(order)).toBe('reserved');
	});

	it('does not allow it once the blanks are picked', () => {
		const [order] = groupByOrder([line('ORD-2026-000102', 1, 'picked'), line('ORD-2026-000102', 2, 'picked')]);

		expect(canSendToPrint(order)).toBe(false);
		expect(orderStatus(order)).toBe('picked');
	});

	it('does not allow it for a released order', () => {
		const [order] = groupByOrder([line('ORD-2026-000104', 1, 'released')]);

		expect(canSendToPrint(order)).toBe(false);
		expect(orderStatus(order)).toBe('released');
	});
});

describe('formatPrice', () => {
	it('turns whole cents into euros', () => {
		expect(formatPrice(1295)).toMatch(/12,95/);
	});
});

// US-WH-06: only a line that is still reserved can be released
describe('canRelease', () => {
	it('allows releasing a reserved line', () => {
		expect(canRelease(line('ORD-2026-000101', 1, 'reserved'))).toBe(true);
	});

	it('does not allow releasing a picked line, because its blanks already left', () => {
		expect(canRelease(line('ORD-2026-000102', 1, 'picked'))).toBe(false);
	});

	it('does not allow releasing a line twice', () => {
		expect(canRelease(line('ORD-2026-000104', 1, 'released'))).toBe(false);
	});
});

describe('releaseReservation', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('releases the line with its reservation reference and reports success', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);

		const outcome = await releaseReservation({ ...line('ORD-2026-000101', 1, 'reserved'), quantity: 2 });

		expect(fetchMock.mock.calls[0][0]).toMatch(/\/warehouse\/api\/reservations\/RES-000001$/);
		expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
		expect(outcome).toEqual({ kind: 'success', message: 'RES-000001 released: 2 × SKU02LW is available again.' });
	});

	it('shows the warehouse error message when the release is refused', async () => {
		const answer = { error: { code: 'INVALID_STATUS', message: 'Reservation RES-000001 has status picked' } };
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(answer), { status: 409 })));

		const outcome = await releaseReservation(line('ORD-2026-000102', 1, 'reserved'));

		expect(outcome).toEqual({ kind: 'error', message: 'Reservation RES-000001 has status picked' });
	});
});

// US-WH-10: the pick is confirmed before the blanks leave the warehouse
describe('pickConfirmationText', () => {
	it('names the order and only the lines that are still reserved', () => {
		const [order] = groupByOrder([
			{ ...line('ORD-2026-000101', 1, 'reserved'), quantity: 2 },
			{ ...line('ORD-2026-000101', 2, 'released'), sku: 'SKU01SB' }
		]);

		expect(pickConfirmationText(order)).toBe(
			'Confirm the pick for ORD-2026-000101: 2 × SKU02LW leave the warehouse for printing. This cannot be undone.'
		);
	});
});

describe('sendToPrint', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function answer(status: number, body: object) {
		const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
		vi.stubGlobal('fetch', fetchMock);
		return fetchMock;
	}

	it('posts the pick with the operator name and reports success when both partners were told', async () => {
		const fetchMock = answer(200, { data: { warning: null } });

		const outcome = await sendToPrint('ORD-2026-000101', '  Jan de Vries ');

		expect(fetchMock.mock.calls[0][0]).toMatch(/\/warehouse\/api\/orders\/ORD-2026-000101\/sent-to-print$/);
		expect(fetchMock.mock.calls[0][1].method).toBe('POST');
		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ data: { operator_id: 'Jan de Vries' } });
		expect(outcome.kind).toBe('success');
	});

	it('sends no operator name when the name field is empty', async () => {
		const fetchMock = answer(200, { data: { warning: null } });

		await sendToPrint('ORD-2026-000101', '   ');

		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ data: {} });
	});

	it('shows a warning when the blanks are picked but a partner could not be told', async () => {
		answer(200, { data: { warning: 'Blanks picked, but printing was not told (404 Not Found)' } });

		const outcome = await sendToPrint('ORD-2026-000101', '');

		expect(outcome).toEqual({ kind: 'warning', message: 'Blanks picked, but printing was not told (404 Not Found)' });
	});

	it('shows the warehouse error when the pick is refused', async () => {
		answer(409, { error: { code: 'DUPLICATE', message: 'Order ORD-2026-000102 was already sent to print' } });

		const outcome = await sendToPrint('ORD-2026-000102', '');

		expect(outcome).toEqual({ kind: 'error', message: 'Order ORD-2026-000102 was already sent to print' });
	});
});

// US-WH-02: SKUs below their reorder point are marked with the label 'Below reorder point'
describe('stockStatusLabel', () => {
	const row: StockRow = {
		sku: 'SKU03MP', name: 'T-shirt', size: 'M', colour: 'Pink', unit_price_cents: 1795,
		quantity_on_hand: 8, quantity_reserved: 0, available_quantity: 8, quantity_in_transit: 50,
		quantity_hong_kong: 0, quantity_owned: 58, reorder_point: 15, reorder_quantity: 50, below_reorder_point: true,
		on_product_list: true, low_stock_alert_open: false, updated_at: '2026-11-30T10:00:00.000Z'
	};

	it("says 'Below reorder point' for a SKU below its reorder point", () => {
		expect(stockStatusLabel(row)).toBe('Below reorder point');
	});

	it('is empty for a SKU at or above its reorder point', () => {
		expect(stockStatusLabel({ ...row, available_quantity: 15, below_reorder_point: false })).toBe('');
	});
});

// US-WH-13: orders that have not yet been picked are listed first
describe('sortForPicking', () => {
	const orders = groupByOrder([
		line('ORD-2026-000103', 1, 'picked'),
		line('ORD-2026-000104', 1, 'released'),
		line('ORD-2026-000105', 1, 'reserved'),
		line('ORD-2026-000102', 1, 'picked'),
		line('ORD-2026-000101', 1, 'reserved')
	]);

	it('puts the orders still to pick first, oldest first, then picked, then released', () => {
		expect(sortForPicking(orders).map((o) => o.order_number)).toEqual([
			'ORD-2026-000101', // to pick, oldest
			'ORD-2026-000105', // to pick
			'ORD-2026-000103', // sent to print, newest first
			'ORD-2026-000102',
			'ORD-2026-000104' // released
		]);
	});

	it('treats an order with one line still reserved as still to pick', () => {
		const partly = groupByOrder([
			line('ORD-2026-000110', 1, 'picked'),
			line('ORD-2026-000111', 1, 'picked'),
			line('ORD-2026-000111', 2, 'reserved')
		]);

		expect(sortForPicking(partly)[0].order_number).toBe('ORD-2026-000111');
	});

	it('does not change the list it was given', () => {
		const before = orders.map((o) => o.order_number);
		sortForPicking(orders);

		expect(orders.map((o) => o.order_number)).toEqual(before);
	});
});

describe('orderStatusLabel', () => {
	it.each([
		['reserved', 'To pick'],
		['picked', 'Sent to print'],
		['released', 'Released']
	])('shows %s as "%s"', (status, label) => {
		const [order] = groupByOrder([line('ORD-2026-000101', 1, status)]);

		expect(orderStatusLabel(order)).toBe(label);
	});
});

// US-WH-07: the page shows whether the control tower got the low-stock message
describe('lowStockAlertText', () => {
	const lowRow: StockRow = {
		sku: 'SKU03MP', name: 'T-shirt', size: 'M', colour: 'Pink', unit_price_cents: 1795,
		quantity_on_hand: 8, quantity_reserved: 0, available_quantity: 8, quantity_in_transit: 50,
		quantity_hong_kong: 0, quantity_owned: 58, reorder_point: 15, reorder_quantity: 50, below_reorder_point: true,
		on_product_list: true, low_stock_alert_open: false, updated_at: '2026-12-02T10:00:00.000Z'
	};

	it("says 'Control tower alerted' when the SKU has an open low-stock alert", () => {
		expect(lowStockAlertText({ ...lowRow, low_stock_alert_open: true })).toBe('Control tower alerted');
	});

	it('is empty when there is no open alert', () => {
		expect(lowStockAlertText(lowRow)).toBe('');
	});
});
