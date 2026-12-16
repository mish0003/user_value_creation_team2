import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	createPurchaseOrder,
	orderQuantityError,
	purchaseOrderCreatedOutcome,
	purchaseOrderLabel,
	receiptLinesFor,
	receiptLinesError,
	receiptOutcome,
	receiveGoods,
	type GoodsReceiptAnswer,
	type PurchaseOrder
} from './goodsReceipt.js';

// PO-2026-000045 from the seed: 200 mugs and 100 small stuffed animals
const order: PurchaseOrder = {
	po_number: 'PO-2026-000045',
	status: 'SENT_TO_SUPPLIER',
	trigger_type: 'AUTO_ROP',
	expected_delivery: null,
	created_at: '2026-11-27T02:00:00.000Z',
	lines: [
		{ line_number: 1, sku: 'SKU02LW', requested_quantity: 200, received_quantity: null },
		{ line_number: 2, sku: 'SKU01SB', requested_quantity: 100, received_quantity: null }
	]
};

// The answer when everything arrived as ordered
const answer: GoodsReceiptAnswer = {
	po_number: 'PO-2026-000045',
	received_at: '2026-12-02T10:30:00.000Z',
	lines: [
		{ line_number: 1, sku: 'SKU02LW', requested_quantity: 200, received_quantity: 200, quantity_mismatch: false },
		{ line_number: 2, sku: 'SKU01SB', requested_quantity: 100, received_quantity: 100, quantity_mismatch: false }
	],
	control_tower_notified: true,
	warning: null,
	quantity_mismatches: 0
};

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('purchaseOrderLabel', () => {
	it('shows the PO number and what was ordered', () => {
		expect(purchaseOrderLabel(order)).toBe('PO-2026-000045: 200 × SKU02LW, 100 × SKU01SB');
	});

	it('says when DHL delivered it at the warehouse', () => {
		expect(purchaseOrderLabel({ ...order, status: 'ARRIVED' })).toBe('PO-2026-000045: 200 × SKU02LW, 100 × SKU01SB (arrived)');
	});

	it('says when Hong Kong has not received a purchase order made by hand yet', () => {
		expect(purchaseOrderLabel({ ...order, status: 'PENDING' })).toBe(
			'PO-2026-000045: 200 × SKU02LW, 100 × SKU01SB (waiting for Hong Kong)'
		);
	});

	it('says when the shipment is in transit', () => {
		expect(purchaseOrderLabel({ ...order, status: 'IN_TRANSIT' })).toBe(
			'PO-2026-000045: 200 × SKU02LW, 100 × SKU01SB (in transit)'
		);
	});
});

// US-WH-09: "I enter the purchase order number and the received quantity per SKU"
describe('receiptLinesFor', () => {
	it('fills in one line per SKU with the ordered quantity', () => {
		expect(receiptLinesFor(order)).toEqual([
			{ line_number: 1, sku: 'SKU02LW', requested_quantity: 200, quantity: 200 },
			{ line_number: 2, sku: 'SKU01SB', requested_quantity: 100, quantity: 100 }
		]);
	});
});

describe('receiptLinesError', () => {
	it('accepts whole numbers of 0 or more', () => {
		const lines = receiptLinesFor(order);
		lines[1].quantity = 0;

		expect(receiptLinesError(lines)).toBeNull();
	});

	it('refuses an empty or negative quantity', () => {
		const lines = receiptLinesFor(order);
		lines[0].quantity = null;
		expect(receiptLinesError(lines)).toBe('The received quantity of SKU02LW must be a whole number of 0 or more.');

		lines[0].quantity = -1;
		expect(receiptLinesError(lines)).toBe('The received quantity of SKU02LW must be a whole number of 0 or more.');
	});

	it('refuses a receipt where nothing arrived', () => {
		const lines = receiptLinesFor(order).map((line) => ({ ...line, quantity: 0 }));

		expect(receiptLinesError(lines)).toBe('Enter the quantity that arrived for at least one line.');
	});
});

describe('receiptOutcome', () => {
	it('lists what was added and says the control tower is told', () => {
		expect(receiptOutcome(answer)).toEqual({
			kind: 'success',
			message:
				'PO-2026-000045 received: 200 × SKU02LW, 100 × SKU01SB added to the stock in Middelburg. The control tower is told.'
		});
	});

	it('warns when a quantity differs from the order', () => {
		const outcome = receiptOutcome({ ...answer, quantity_mismatches: 1 });

		expect(outcome.kind).toBe('warning');
		expect(outcome.message).toContain('1 line(s) differ from the order: a quantity mismatch alert was saved.');
	});

	it('warns when the control tower could not be told', () => {
		const outcome = receiptOutcome({
			...answer,
			control_tower_notified: false,
			warning: 'Goods received, but the control tower was not told (fetch failed)'
		});

		expect(outcome.kind).toBe('warning');
		expect(outcome.message).toContain('Goods received, but the control tower was not told (fetch failed).');
	});
});

describe('receiveGoods', () => {
	it('posts the received quantity per line with the operator name', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: answer }), { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);

		const outcome = await receiveGoods('PO-2026-000045', receiptLinesFor(order), ' Jan de Vries ');

		expect(fetchMock.mock.calls[0][0]).toMatch(/\/warehouse\/api\/purchase-orders\/PO-2026-000045\/receipt$/);
		expect(fetchMock.mock.calls[0][1].method).toBe('POST');
		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
			data: {
				lines: [
					{ line_number: 1, sku: 'SKU02LW', quantity: 200 },
					{ line_number: 2, sku: 'SKU01SB', quantity: 100 }
				],
				operator_id: 'Jan de Vries'
			}
		});
		expect(outcome.kind).toBe('success');
	});

	it('shows the warehouse error when the receipt is refused', async () => {
		const refused = { error: { code: 'DUPLICATE', message: 'Purchase order PO-2026-000045 was already received' } };
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(refused), { status: 409 })));

		const outcome = await receiveGoods('PO-2026-000045', receiptLinesFor(order), '');

		expect(outcome).toEqual({ kind: 'error', message: 'Purchase order PO-2026-000045 was already received' });
	});
});

// S3-12: a purchase order made by hand for one SKU
describe('orderQuantityError', () => {
	it('accepts a whole number of 1 or more', () => {
		expect(orderQuantityError(150)).toBeNull();
		expect(orderQuantityError(1)).toBeNull();
	});

	it('refuses an empty field, 0, a negative number or a fraction', () => {
		for (const quantity of [null, 0, -5, 2.5]) {
			expect(orderQuantityError(quantity)).toBe('The quantity to order must be a whole number of 1 or more.');
		}
	});
});

describe('purchaseOrderCreatedOutcome', () => {
	const created = {
		purchase_order: { ...order, po_number: 'PO-2026-000047', status: 'SENT_TO_SUPPLIER', lines: [{ line_number: 1, sku: 'SKU03MP', requested_quantity: 150, received_quantity: null }] },
		hong_kong_notified: true,
		warning: null
	};

	it('says it was sent to Hong Kong and where to find it', () => {
		expect(purchaseOrderCreatedOutcome(created)).toEqual({
			kind: 'success',
			message: 'PO-2026-000047 for 150 × SKU03MP is sent to Hong Kong. It shows under Goods receipt.'
		});
	});

	it('warns while Hong Kong has not received it yet', () => {
		const waiting = { ...created, hong_kong_notified: false, warning: 'Hong Kong has not received it yet (fetch failed); the warehouse keeps trying' };

		expect(purchaseOrderCreatedOutcome(waiting)).toEqual({
			kind: 'warning',
			message: 'PO-2026-000047 for 150 × SKU03MP is saved. Hong Kong has not received it yet (fetch failed); the warehouse keeps trying.'
		});
	});
});

describe('createPurchaseOrder', () => {
	it('posts the SKU and the quantity', async () => {
		const created = { purchase_order: { ...order, po_number: 'PO-2026-000047' }, hong_kong_notified: true, warning: null };
		const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: created }), { status: 201 }));
		vi.stubGlobal('fetch', fetchMock);

		const outcome = await createPurchaseOrder('SKU03MP', 150);

		expect(fetchMock.mock.calls[0][0]).toMatch(/\/warehouse\/api\/purchase-orders$/);
		expect(fetchMock.mock.calls[0][1].method).toBe('POST');
		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ data: { sku: 'SKU03MP', quantity: 150 } });
		expect(outcome.kind).toBe('success');
	});

	it('shows the warehouse error when the purchase order is refused', async () => {
		const refused = { error: { code: 'NOT_FOUND', message: 'SKU SKU09XX is not on the product list' } };
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(refused), { status: 404 })));

		expect(await createPurchaseOrder('SKU09XX', 5)).toEqual({ kind: 'error', message: 'SKU SKU09XX is not on the product list' });
	});
});
