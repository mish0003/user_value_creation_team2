import { describe, it, expect, vi } from 'vitest';
import { canPlaceHold, canRelease, placeCustomsHold, releaseFromCustoms, todayUtc } from './customs.js';
import type { PurchaseOrderDetail, Shipment } from './purchaseOrders.js';

const inTransit: Shipment = {
	asn_number: 'ASN-000044',
	status: 'in_transit',
	dispatched_at: '2026-11-23T09:00:00.000Z',
	eta: '2026-12-08',
	dispatch_notice_sent: true,
	customs_location: null,
	expected_release_date: null,
	lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 300 }]
};
const inCustoms: Shipment = { ...inTransit, status: 'in_customs', customs_location: 'Port of Rotterdam', expected_release_date: '2026-12-12' };

const purchaseOrder = (shipment: Shipment): PurchaseOrderDetail => ({
	po_number: 'PO-2026-000044',
	status: 'dispatched',
	planned_dispatch_date: '2026-11-23',
	eta: '2026-12-08',
	dispatch_notice_sent: true,
	lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 300 }],
	received_at: '2026-11-02T02:00:00.000Z',
	updated_at: '2026-12-08T10:00:00.000Z',
	shipments: [shipment]
});

function answer(status: number, body: unknown) {
	return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

const hold = { customs_location: 'Port of Rotterdam', expected_release_date: '2026-12-12' };

describe('placeCustomsHold (US-HK-09)', () => {
	it('sends the location and release date through the gateway and reports success', async () => {
		const updated = purchaseOrder(inCustoms);
		const request = vi.fn().mockReturnValue(answer(200, { data: { purchase_order: updated, control_tower_notified: true, warning: null } }));

		const outcome = await placeCustomsHold('PO-2026-000044', hold, request);

		expect(request.mock.calls[0][0]).toMatch(/\/hongkong\/api\/purchase-orders\/PO-2026-000044\/customs-hold$/);
		expect(request.mock.calls[0][1].method).toBe('POST');
		expect(JSON.parse(request.mock.calls[0][1].body)).toEqual(hold);
		expect(outcome).toEqual({
			kind: 'success',
			message: 'ASN-000044 is held in customs at Port of Rotterdam, expected release 2026-12-12. The control tower was told.',
			purchaseOrder: updated
		});
	});

	it('shows the warning when the hold is saved but the control tower was not told', async () => {
		const warning = 'The customs hold is saved, but the control tower was not told: fetch failed';
		const request = vi.fn().mockReturnValue(answer(200, { data: { purchase_order: purchaseOrder(inCustoms), control_tower_notified: false, warning } }));

		const outcome = await placeCustomsHold('PO-2026-000044', hold, request);

		expect(outcome.kind).toBe('warning');
		expect(outcome.message).toBe(warning);
		expect(outcome.purchaseOrder?.shipments[0].status).toBe('in_customs');
	});

	it('shows the field message for a release date in the past', async () => {
		const request = vi.fn().mockReturnValue(
			answer(400, { error: { code: 'VALIDATION_ERROR', message: 'Validation failed', details: [{ field: 'expected_release_date', message: 'expected_release_date cannot be in the past' }] } })
		);
		expect(await placeCustomsHold('PO-2026-000044', { ...hold, expected_release_date: '2020-01-01' }, request)).toEqual({
			kind: 'error',
			message: 'expected_release_date cannot be in the past'
		});
	});

	it('shows the message when the shipment is already held', async () => {
		const request = vi.fn().mockReturnValue(answer(409, { error: { code: 'INVALID_STATUS', message: 'Shipment ASN-000044 is already held in customs' } }));
		expect(await placeCustomsHold('PO-2026-000044', hold, request)).toEqual({ kind: 'error', message: 'Shipment ASN-000044 is already held in customs' });
	});

	it('says so when the gateway cannot be reached', async () => {
		const request = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
		const outcome = await placeCustomsHold('PO-2026-000044', hold, request);
		expect(outcome.kind).toBe('error');
		expect(outcome.message).toMatch(/could not be reached/);
	});
});

describe('releaseFromCustoms (US-HK-10)', () => {
	it('calls the release endpoint and reports that the shipment is back in transit', async () => {
		const updated = purchaseOrder(inTransit);
		const request = vi.fn().mockReturnValue(answer(200, { data: { purchase_order: updated, control_tower_notified: true, warning: null } }));

		const outcome = await releaseFromCustoms('PO-2026-000044', request);

		expect(request.mock.calls[0][0]).toMatch(/\/hongkong\/api\/purchase-orders\/PO-2026-000044\/customs-release$/);
		expect(request.mock.calls[0][1].method).toBe('POST');
		expect(outcome).toEqual({
			kind: 'success',
			message: 'ASN-000044 is released from customs and back in transit. The control tower was told.',
			purchaseOrder: updated
		});
	});

	it('shows the message when the shipment is not held', async () => {
		const request = vi.fn().mockReturnValue(answer(409, { error: { code: 'INVALID_STATUS', message: 'Shipment ASN-000044 is not held in customs' } }));
		expect(await releaseFromCustoms('PO-2026-000044', request)).toEqual({ kind: 'error', message: 'Shipment ASN-000044 is not held in customs' });
	});
});

describe('which shipment gets which button', () => {
	it('offers the hold only for the newest shipment while it is in transit', () => {
		expect(canPlaceHold(inTransit, 0)).toBe(true);
		expect(canPlaceHold(inCustoms, 0)).toBe(false);
		expect(canPlaceHold(inTransit, 1)).toBe(false);
	});

	it('offers the release only for the newest shipment while it is in customs', () => {
		expect(canRelease(inCustoms, 0)).toBe(true);
		expect(canRelease(inTransit, 0)).toBe(false);
		expect(canRelease(inCustoms, 1)).toBe(false);
	});
});

describe('todayUtc', () => {
	it('is the UTC date, also late in the evening in Europe', () => {
		expect(todayUtc(new Date('2026-12-08T23:30:00+01:00'))).toBe('2026-12-08');
		expect(todayUtc(new Date('2026-12-09T00:30:00+01:00'))).toBe('2026-12-08');
	});
});
