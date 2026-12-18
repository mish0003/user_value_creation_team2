import { describe, expect, it } from 'vitest';
import { STATUS_STEPS, TRACKING_REFRESH_MS, exceptionLabels, originalPromisedDate, promisedDate, statusLabel, statusStep } from './status';
import type { OrderTracking } from './orders';

function tracking(extra: Partial<OrderTracking>): OrderTracking {
	return { available: true, status: null, open_exceptions: [], promised_delivery_date: null, last_update_at: null, ...extra };
}

describe('statusLabel (US-WS-10)', () => {
	it('puts every control tower status into words', () => {
		expect(statusLabel(tracking({ status: 'received_reserved' }))).toBe('Order received');
		expect(statusLabel(tracking({ status: 'sent_to_print' }))).toBe('Being printed');
		expect(statusLabel(tracking({ status: 'printed_ready' }))).toBe('Printed, ready to ship');
		expect(statusLabel(tracking({ status: 'picked_up' }))).toBe('Picked up by DHL');
		expect(statusLabel(tracking({ status: 'in_transit' }))).toBe('On its way');
		expect(statusLabel(tracking({ status: 'delivered' }))).toBe('Delivered');
	});

	it('says "Order received" when the control tower does not know the order yet', () => {
		expect(statusLabel(tracking({ status: null }))).toBe('Order received');
	});

	it('says so when the control tower cannot be reached', () => {
		expect(statusLabel(tracking({ available: false }))).toBe("We can't show the status right now");
	});

	it('shows an unknown status readable instead of hiding it', () => {
		expect(statusLabel(tracking({ status: 'returned_to_sender' }))).toBe('returned to sender');
	});
});

describe('exceptionLabels (US-WS-10)', () => {
	it('tells the customer about open problems', () => {
		expect(exceptionLabels(tracking({ open_exceptions: ['print_breakdown', 'failed_delivery', 'shipment_unknown', 'something_new'] })))
			.toEqual(['Printing is delayed', 'Delivery attempt failed', 'Delivery is delayed', 'something new']);
	});
});

describe('promisedDate', () => {
	it('uses the control tower date when it has one, because it can change', () => {
		expect(promisedDate({ promised_delivery_date: '2026-12-04', tracking: tracking({ promised_delivery_date: '2026-12-08' }) })).toBe('2026-12-08');
		expect(promisedDate({ promised_delivery_date: '2026-12-04', tracking: tracking({}) })).toBe('2026-12-04');
	});
});

// US-CT-23: a new promised date is visible in the web shop order overview within 1 minute
describe('a changed promised date (US-CT-23)', () => {
	it('My orders asks the control tower again well within a minute', () => {
		expect(TRACKING_REFRESH_MS).toBeLessThanOrEqual(30_000);
	});

	it('shows the original date when the control tower has moved the promise', () => {
		const order = { promised_delivery_date: '2026-12-04', tracking: tracking({ promised_delivery_date: '2026-12-08' }) };
		expect(promisedDate(order)).toBe('2026-12-08');
		expect(originalPromisedDate(order)).toBe('2026-12-04');
	});

	it('shows nothing extra when the promise is unchanged or the control tower is not reachable', () => {
		expect(originalPromisedDate({ promised_delivery_date: '2026-12-04', tracking: tracking({ promised_delivery_date: '2026-12-04' }) })).toBeNull();
		expect(originalPromisedDate({ promised_delivery_date: '2026-12-04', tracking: { ...tracking({}), available: false } })).toBeNull();
	});
});

describe('statusStep', () => {
	it('counts from "Order received" to "Delivered"', () => {
		expect(statusStep(tracking({ status: null }))).toBe(0);
		expect(statusStep(tracking({ status: 'received_reserved' }))).toBe(0);
		expect(statusStep(tracking({ status: 'in_transit' }))).toBe(4);
		expect(statusStep(tracking({ status: 'delivered' }))).toBe(STATUS_STEPS.length - 1);
	});

	it('is -1 when the status is unknown or not available', () => {
		expect(statusStep(tracking({ available: false }))).toBe(-1);
		expect(statusStep(tracking({ status: 'returned_to_sender' }))).toBe(-1);
	});
});
