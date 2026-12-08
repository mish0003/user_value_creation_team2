import { describe, expect, it } from 'vitest';
import { exceptionLabels, promisedDate, statusLabel } from './status';
import type { OrderTracking } from './orders';

function tracking(extra: Partial<OrderTracking>): OrderTracking {
	return { available: true, status: null, open_exceptions: [], promised_delivery_date: null, last_update_at: null, ...extra };
}

describe('statusLabel (US-WS-10)', () => {
	it('puts every control tower status into words', () => {
		expect(statusLabel(tracking({ status: 'received_reserved' }))).toBe('Order received');
		expect(statusLabel(tracking({ status: 'sent_to_print' }))).toBe('Being printed');
		expect(statusLabel(tracking({ status: 'printed_ready' }))).toBe('Printed, ready to ship');
		expect(statusLabel(tracking({ status: 'in_transit' }))).toBe('On its way');
		expect(statusLabel(tracking({ status: 'delivered' }))).toBe('Delivered');
	});

	it('says "Order received" when the control tower does not know the order yet', () => {
		expect(statusLabel(tracking({ status: null }))).toBe('Order received');
	});

	it('says so when the control tower cannot be reached', () => {
		expect(statusLabel(tracking({ available: false }))).toBe('Status not available right now');
	});

	it('shows an unknown status readable instead of hiding it', () => {
		expect(statusLabel(tracking({ status: 'returned_to_sender' }))).toBe('returned to sender');
	});
});

describe('exceptionLabels (US-WS-10)', () => {
	it('tells the customer about open problems', () => {
		expect(exceptionLabels(tracking({ open_exceptions: ['print_breakdown', 'failed_delivery', 'something_new'] })))
			.toEqual(['Printing is delayed', 'Delivery attempt failed', 'something new']);
	});
});

describe('promisedDate', () => {
	it('uses the control tower date when it has one, because it can change', () => {
		expect(promisedDate({ promised_delivery_date: '2026-12-04', tracking: tracking({ promised_delivery_date: '2026-12-08' }) })).toBe('2026-12-08');
		expect(promisedDate({ promised_delivery_date: '2026-12-04', tracking: tracking({}) })).toBe('2026-12-04');
	});
});
