import { describe, it, expect } from 'vitest';
import {
	totalQuantity,
	isEtaAllowed,
	todayIsoDate,
	canDispatch,
	needsNoticeResend,
	type PurchaseOrder
} from './purchaseOrders.js';

const purchaseOrder: PurchaseOrder = {
	po_number: 'PO-2026-000045',
	status: 'received',
	planned_dispatch_date: '2026-12-18',
	eta: null,
	asn_number: null,
	dispatch_notice_sent: null,
	lines: [
		{ line_number: 1, sku: 'SKU02LW', quantity: 200 },
		{ line_number: 2, sku: 'SKU01SB', quantity: 100 }
	],
	received_at: '2026-11-27T02:00:00.000Z',
	updated_at: '2026-11-27T02:00:00.000Z'
};

const dispatchedOrder: PurchaseOrder = {
	...purchaseOrder,
	status: 'dispatched',
	eta: '2026-12-12',
	asn_number: 'ASN-000002',
	dispatch_notice_sent: true
};

const now = new Date('2026-11-28T11:00:00Z');

describe('totalQuantity', () => {
	it('adds up the quantity of every line', () => {
		expect(totalQuantity(purchaseOrder)).toBe(300);
	});

	it('is 0 for a purchase order without lines', () => {
		expect(totalQuantity({ ...purchaseOrder, lines: [] })).toBe(0);
	});
});

describe('isEtaAllowed (BR4)', () => {
	it('accepts today and later', () => {
		expect(todayIsoDate(now)).toBe('2026-11-28');
		expect(isEtaAllowed('2026-11-28', now)).toBe(true);
		expect(isEtaAllowed('2026-12-12', now)).toBe(true);
	});

	it('rejects an empty field and a date before today', () => {
		expect(isEtaAllowed('', now)).toBe(false);
		expect(isEtaAllowed('2026-11-27', now)).toBe(false);
	});
});

describe('which button a purchase order gets', () => {
	it('a received order can be dispatched', () => {
		expect(canDispatch(purchaseOrder)).toBe(true);
		expect(needsNoticeResend(purchaseOrder)).toBe(false);
	});

	it('a dispatched order whose notice arrived gets no button', () => {
		expect(canDispatch(dispatchedOrder)).toBe(false);
		expect(needsNoticeResend(dispatchedOrder)).toBe(false);
	});

	it('a dispatched order whose notice did not arrive can resend it (E3)', () => {
		expect(needsNoticeResend({ ...dispatchedOrder, dispatch_notice_sent: false })).toBe(true);
	});
});
