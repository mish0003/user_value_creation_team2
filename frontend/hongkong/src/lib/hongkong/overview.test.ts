import { describe, expect, it } from 'vitest';
import { countLabel, summarizePurchaseOrders } from './overview.js';
import type { PurchaseOrder } from './purchaseOrders.js';

function purchaseOrder(po_number: string, status: string, quantities: number[]): PurchaseOrder {
	return {
		po_number,
		status,
		planned_dispatch_date: '2026-12-18',
		eta: null,
		dispatch_notice_sent: null,
		lines: quantities.map((quantity, index) => ({ line_number: index + 1, sku: 'SKU02LW', quantity })),
		received_at: '2026-11-27T02:00:00.000Z',
		updated_at: '2026-11-27T02:00:00.000Z'
	};
}

describe('summarizePurchaseOrders', () => {
	it('counts received and partially dispatched orders as still to dispatch', () => {
		const summary = summarizePurchaseOrders([
			purchaseOrder('PO-2026-000046', 'received', [150]),
			purchaseOrder('PO-2026-000045', 'partially_dispatched', [200, 100]),
			purchaseOrder('PO-2026-000044', 'dispatched', [300])
		]);
		expect(summary).toEqual({ toDispatch: 2, toDispatchUnits: 450, dispatched: 1, totalUnits: 750 });
	});

	it('is all zero without purchase orders', () => {
		expect(summarizePurchaseOrders([])).toEqual({ toDispatch: 0, toDispatchUnits: 0, dispatched: 0, totalUnits: 0 });
	});
});

describe('countLabel', () => {
	it('uses the plural except for one', () => {
		expect(countLabel(0, 'purchase order')).toBe('0 purchase orders');
		expect(countLabel(1, 'purchase order')).toBe('1 purchase order');
		expect(countLabel(2, 'unit')).toBe('2 units');
	});
});
