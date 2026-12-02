import { describe, it, expect } from 'vitest';
import { totalQuantity, dispatchPurchaseOrder, resendDispatchNotice, type PurchaseOrder } from './purchaseOrders.js';
import { vi } from 'vitest';

const purchaseOrder: PurchaseOrder = {
	po_number: 'PO-2026-000045',
	status: 'received',
	planned_dispatch_date: '2026-12-18',
	eta: null,
	dispatch_notice_sent: null,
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

function answer(status: number, body: unknown) {
	return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

describe('dispatchPurchaseOrder', () => {
	it('calls the dispatch endpoint through the gateway and reports success', async () => {
		const request = vi.fn().mockReturnValue(
			answer(200, { data: { purchase_order: { eta: '2026-12-14' }, control_tower_notified: true, warning: null } })
		);
		const outcome = await dispatchPurchaseOrder(purchaseOrder, request);
		expect(request.mock.calls[0][0]).toMatch(/\/hongkong\/api\/purchase-orders\/PO-2026-000045\/dispatch$/);
		expect(request.mock.calls[0][1].method).toBe('POST');
		expect(outcome).toEqual({
			kind: 'success',
			message: 'PO-2026-000045 is dispatched (ETA warehouse 2026-12-14). The control tower was told.'
		});
	});

	it('shows the warning when the control tower was not told', async () => {
		const warning = 'Dispatched, but the control tower was not told: fetch failed. Press Resend to try again.';
		const request = vi.fn().mockReturnValue(answer(200, { data: { purchase_order: {}, control_tower_notified: false, warning } }));
		expect(await dispatchPurchaseOrder(purchaseOrder, request)).toEqual({ kind: 'warning', message: warning });
	});

	it('shows the error message, e.g. when already dispatched', async () => {
		const request = vi.fn().mockReturnValue(answer(409, { error: { code: 'DUPLICATE', message: 'already dispatched' } }));
		expect(await dispatchPurchaseOrder(purchaseOrder, request)).toEqual({ kind: 'error', message: 'already dispatched' });
	});

	it('shows a clear message when the gateway cannot be reached', async () => {
		const request = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
		expect((await dispatchPurchaseOrder(purchaseOrder, request)).kind).toBe('error');
	});
});

describe('resendDispatchNotice', () => {
	it('calls the dispatch-notice endpoint', async () => {
		const request = vi.fn().mockReturnValue(
			answer(200, { data: { purchase_order: { eta: '2026-12-14' }, control_tower_notified: true, warning: null } })
		);
		await resendDispatchNotice(purchaseOrder, request);
		expect(request.mock.calls[0][0]).toMatch(/\/PO-2026-000045\/dispatch-notice$/);
	});
});
