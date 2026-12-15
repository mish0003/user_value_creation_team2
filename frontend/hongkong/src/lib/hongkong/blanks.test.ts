import { describe, expect, it } from 'vitest';
import { BLANKS, blankForSku, shortfall, stockBySku } from './blanks.js';
import type { PurchaseOrder, PurchaseOrderLine } from './purchaseOrders.js';

function purchaseOrder(status: string, lines: [sku: string, quantity: number][]): PurchaseOrder {
	return {
		po_number: 'PO-2026-000046',
		status,
		planned_dispatch_date: '2026-12-18',
		eta: null,
		dispatch_notice_sent: null,
		lines: lines.map(([sku, quantity], index): PurchaseOrderLine => ({ line_number: index + 1, sku, quantity })),
		received_at: '2026-11-27T02:00:00.000Z',
		updated_at: '2026-11-27T02:00:00.000Z'
	};
}

// The seed of the Hong Kong service: two purchase orders still to dispatch, one dispatched
const SEED = [
	purchaseOrder('received', [['SKU03MP', 150]]),
	purchaseOrder('received', [['SKU02LW', 200], ['SKU01SB', 100]]),
	purchaseOrder('dispatched', [['SKU02LW', 300]])
];

describe('blankForSku', () => {
	it('finds the blank of every seeded SKU by its product number', () => {
		expect(blankForSku('SKU02LW')?.name).toBe('Mug');
		expect(blankForSku('SKU03MP')?.name).toBe('T-shirt');
		expect(blankForSku('SKU01SB')?.name).toBe('Stuffed animal');
		expect(blankForSku('SKU01MW')?.name).toBe('Stuffed animal');
	});

	it('returns null for a SKU the catalog does not know', () => {
		expect(blankForSku('SKU09XX')).toBeNull();
	});

	it('lists every variant under the right product', () => {
		for (const blank of BLANKS) {
			for (const variant of blank.variants) expect(blankForSku(variant.sku)).toBe(blank);
		}
	});
});

describe('stockBySku', () => {
	it('takes what was dispatched off the produced stock and counts what is still ordered', () => {
		const stock = stockBySku(SEED);
		expect(stock.get('SKU02LW')).toEqual({ produced: 800, shipped: 300, available: 500, onOpenOrders: 200 });
		expect(stock.get('SKU03MP')).toEqual({ produced: 90, shipped: 0, available: 90, onOpenOrders: 150 });
		expect(stock.get('SKU01MW')).toEqual({ produced: 250, shipped: 0, available: 250, onOpenOrders: 0 });
	});

	it('never shows less than 0 available', () => {
		const stock = stockBySku([purchaseOrder('dispatched', [['SKU03MP', 150]])]);
		expect(stock.get('SKU03MP')?.available).toBe(0);
	});

	it('leaves out SKUs the catalog does not know', () => {
		expect(stockBySku([purchaseOrder('received', [['SKU09XX', 5]])]).has('SKU09XX')).toBe(false);
	});
});

describe('shortfall', () => {
	const stock = stockBySku(SEED);

	it('is how many units of a line are missing', () => {
		expect(shortfall(stock, 'SKU03MP', 150)).toBe(60);
	});

	it('is 0 when there is enough, or for a SKU without stock numbers', () => {
		expect(shortfall(stock, 'SKU02LW', 200)).toBe(0);
		expect(shortfall(stock, 'SKU01SB', 100)).toBe(0);
		expect(shortfall(stock, 'SKU09XX', 999)).toBe(0);
	});
});
