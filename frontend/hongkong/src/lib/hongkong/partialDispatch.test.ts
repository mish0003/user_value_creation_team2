import { describe, it, expect, vi } from 'vitest';
import { describeShortLines, dispatchFewerUnits, fullQuantities, quantityError, shortLines } from './partialDispatch.js';
import type { PurchaseOrder } from './purchaseOrders.js';

// US-HK-11: dispatch fewer units than ordered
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

function answer(status: number, body: unknown) {
	return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

describe('the form', () => {
	it('starts with every line in full', () => {
		expect(fullQuantities(purchaseOrder)).toEqual({ 1: 200, 2: 100 });
	});

	it('accepts 1 up to the ordered quantity', () => {
		const line = purchaseOrder.lines[1];
		expect(quantityError(line, 1)).toBeNull();
		expect(quantityError(line, 100)).toBeNull();
		expect(quantityError(line, 0)).toBe('Ship 1 to 100 units');
		expect(quantityError(line, 101)).toBe('Ship 1 to 100 units');
		expect(quantityError(line, 2.5)).toBe('Ship 1 to 100 units');
		expect(quantityError(line, null)).toBe('Ship 1 to 100 units');
	});

	it('lists the lines shipped short with the missing units', () => {
		const short = shortLines(purchaseOrder, { 1: 200, 2: 60 });
		expect(short).toEqual([{ line_number: 2, sku: 'SKU01SB', ordered: 100, shipped: 60, missing: 40 }]);
		expect(describeShortLines(short)).toBe('SKU01SB 60 of 100 (40 missing)');
	});
});

describe('dispatchFewerUnits', () => {
	it('sends only the lines with fewer units and reports what was shipped short', async () => {
		const request = vi.fn().mockReturnValue(answer(200, { data: { purchase_order: { eta: '2026-12-23' }, control_tower_notified: true, warning: null } }));

		const outcome = await dispatchFewerUnits(purchaseOrder, { 1: 200, 2: 60 }, request);

		expect(request.mock.calls[0][0]).toMatch(/\/hongkong\/api\/purchase-orders\/PO-2026-000045\/dispatch$/);
		expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ lines: [{ line_number: 2, quantity: 60 }] });
		expect(outcome).toEqual({
			kind: 'success',
			message: 'PO-2026-000045 is dispatched with fewer units: SKU01SB 60 of 100 (40 missing) (ETA warehouse 2026-12-23). The control tower was told.'
		});
	});

	it('dispatches in full when no quantity was lowered', async () => {
		const request = vi.fn().mockReturnValue(answer(200, { data: { purchase_order: { eta: '2026-12-23' }, control_tower_notified: true, warning: null } }));
		const outcome = await dispatchFewerUnits(purchaseOrder, { 1: 200, 2: 100 }, request);
		expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({});
		expect(outcome.message).toContain('is dispatched in full');
	});

	it('shows the warning when the control tower was not told', async () => {
		const warning = 'Dispatched, but the control tower was not told: fetch failed. Press Resend to try again.';
		const request = vi.fn().mockReturnValue(answer(200, { data: { purchase_order: {}, control_tower_notified: false, warning } }));
		expect(await dispatchFewerUnits(purchaseOrder, { 2: 60 }, request)).toEqual({ kind: 'warning', message: warning });
	});

	it('shows the field message when the service refuses a quantity', async () => {
		const request = vi.fn().mockReturnValue(
			answer(400, { error: { code: 'VALIDATION_ERROR', message: 'Line 2 (SKU01SB): ship 1 to 100 units', details: [{ field: 'lines.0.quantity', message: 'Line 2 (SKU01SB): ship 1 to 100 units' }] } })
		);
		expect(await dispatchFewerUnits(purchaseOrder, { 2: 60 }, request)).toEqual({ kind: 'error', message: 'Line 2 (SKU01SB): ship 1 to 100 units' });
	});

	it('says so when the gateway cannot be reached', async () => {
		const request = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
		expect((await dispatchFewerUnits(purchaseOrder, { 2: 60 }, request)).message).toMatch(/could not be reached/);
	});
});
