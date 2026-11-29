import { describe, it, expect } from 'vitest';
import { totalQuantity, type PurchaseOrder } from './purchaseOrders.js';

const purchaseOrder: PurchaseOrder = {
	po_number: 'PO-2026-000045',
	status: 'received',
	planned_dispatch_date: '2026-12-18',
	eta: null,
	lines: [
		{ line_number: 1, sku: 'SKU02LW', quantity: 200 },
		{ line_number: 2, sku: 'SKU01SB', quantity: 100 }
	],
	received_at: '2026-11-27T02:00:00.000Z',
	updated_at: '2026-11-27T02:00:00.000Z'
};

describe('totalQuantity', () => {
	it('adds up the quantity of every line', () => {
		expect(totalQuantity(purchaseOrder)).toBe(300);
	});

	it('is 0 for a purchase order without lines', () => {
		expect(totalQuantity({ ...purchaseOrder, lines: [] })).toBe(0);
	});
});
