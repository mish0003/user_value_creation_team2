import { describe, it, expect } from 'vitest';
import {
	totalQuantity,
	statusLabel,
	receivedDate,
	dispatchPurchaseOrder,
	resendDispatchNotice,
	loadPurchaseOrder,
	shipmentStatusLabel,
	formatTimestamp,
	applyLoad,
	type PurchaseOrder
} from './purchaseOrders.js';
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

describe('statusLabel (US-HK-03)', () => {
	it('tells the supplier that a received purchase order still has to be dispatched', () => {
		expect(statusLabel('received')).toBe('Received – to dispatch');
	});

	it('shows a dispatched purchase order as Dispatched', () => {
		expect(statusLabel('dispatched')).toBe('Dispatched');
	});

	it('shows an unknown status as it is, so nothing disappears from the list', () => {
		expect(statusLabel('in_customs')).toBe('in_customs');
	});
});

describe('receivedDate', () => {
	it('shows the day the purchase order came in', () => {
		expect(receivedDate(purchaseOrder)).toBe('2026-11-27');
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

describe('dispatchPurchaseOrder with the DHL booking', () => {
	it('names the DHL transport that was booked', async () => {
		const request = vi.fn().mockReturnValue(
			answer(200, { data: { purchase_order: { eta: '2026-12-14' }, control_tower_notified: true, dhl_booked: true, dhl_shipment_id: 'SHP-000313', warning: null } })
		);
		expect((await dispatchPurchaseOrder(purchaseOrder, request)).message).toBe(
			'PO-2026-000045 is dispatched (ETA warehouse 2026-12-14). The control tower was told. DHL transport SHP-000313 is booked.'
		);
	});

	it('warns when DHL could not book the transport', async () => {
		const warning = 'DHL could not book the transport to the warehouse: fetch failed. Book it in the DHL app.';
		const request = vi.fn().mockReturnValue(
			answer(200, { data: { purchase_order: { eta: '2026-12-14' }, control_tower_notified: true, dhl_booked: false, dhl_shipment_id: null, warning } })
		);
		expect(await dispatchPurchaseOrder(purchaseOrder, request)).toEqual({ kind: 'warning', message: warning });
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

describe('loadPurchaseOrder (US-HK-04)', () => {
	it('loads one purchase order with its shipments through the gateway', async () => {
		const detail = { ...purchaseOrder, shipments: [] };
		const request = vi.fn().mockReturnValue(answer(200, { data: detail }));

		const result = await loadPurchaseOrder('PO-2026-000045', request);

		expect(request.mock.calls[0][0]).toMatch(/\/hongkong\/api\/purchase-orders\/PO-2026-000045$/);
		expect(result).toEqual({ kind: 'found', purchaseOrder: detail });
	});

	it('shows the message from the API when the purchase order does not exist', async () => {
		const request = vi.fn().mockReturnValue(
			answer(404, { error: { code: 'NOT_FOUND', message: 'Purchase order PO-2026-999999 does not exist' } })
		);
		expect(await loadPurchaseOrder('PO-2026-999999', request)).toEqual({
			kind: 'error',
			message: 'Purchase order PO-2026-999999 does not exist'
		});
	});

	it('names what is wrong with a badly formatted po_number', async () => {
		const request = vi.fn().mockReturnValue(
			answer(400, {
				error: {
					code: 'VALIDATION_ERROR',
					message: 'One or more fields are missing or have the wrong format',
					details: [{ field: 'po_number', message: 'po_number must look like PO-2026-000045' }]
				}
			})
		);
		expect(await loadPurchaseOrder('PO-1', request)).toEqual({
			kind: 'error',
			message: 'po_number must look like PO-2026-000045'
		});
	});

	it('gives a clear message when the gateway cannot be reached', async () => {
		const request = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
		const result = await loadPurchaseOrder('PO-2026-000045', request);
		expect(result.kind).toBe('error');
	});
});

describe('shipmentStatusLabel', () => {
	it('shows the shipment statuses in words', () => {
		expect(shipmentStatusLabel('in_transit')).toBe('In transit');
		expect(shipmentStatusLabel('in_customs')).toBe('In customs');
	});

	it('shows an unknown status as it is', () => {
		expect(shipmentStatusLabel('delivered')).toBe('delivered');
	});
});

describe('formatTimestamp', () => {
	it('shows date and time in UTC', () => {
		expect(formatTimestamp('2026-11-23T09:00:00.000Z')).toBe('2026-11-23 09:00 UTC');
	});
});

// Review of #252: one failed 5-second poll must not hide the page
describe('applyLoad', () => {
	it('shows the loaded data and clears any message', () => {
		expect(applyLoad(null, { kind: 'found', data: purchaseOrder })).toEqual({ data: purchaseOrder, errorMessage: '', refreshNotice: '' });
	});

	it('shows the full error while nothing was loaded yet', () => {
		expect(applyLoad(null, { kind: 'error', message: 'Purchase order PO-2026-999999 does not exist' })).toEqual({
			data: null,
			errorMessage: 'Purchase order PO-2026-999999 does not exist',
			refreshNotice: ''
		});
	});

	it('keeps the data on screen when a reload fails, with a small notice', () => {
		expect(applyLoad(purchaseOrder, { kind: 'error', message: '502 Bad Gateway' })).toEqual({
			data: purchaseOrder,
			errorMessage: '',
			refreshNotice: 'Could not refresh: 502 Bad Gateway. The data below may be out of date.'
		});
	});

	it('removes the notice when the next reload works', () => {
		const updated = { ...purchaseOrder, status: 'dispatched' };
		expect(applyLoad(purchaseOrder, { kind: 'found', data: updated })).toEqual({ data: updated, errorMessage: '', refreshNotice: '' });
	});
});
