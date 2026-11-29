import { describe, it, expect } from 'vitest';
import { canSendToPrint, formatPrice, groupByOrder, orderStatus, type Reservation } from './stock.js';

// One reserved order line; only the fields that matter change per test
function line(orderNumber: string, lineNumber: number, status: string): Reservation {
	return {
		reservation_ref: `RES-00000${lineNumber}`,
		order_number: orderNumber,
		line_number: lineNumber,
		sku: 'SKU02LW',
		quantity: 1,
		status,
		updated_at: '2026-11-29T10:00:00.000Z'
	};
}

describe('groupByOrder', () => {
	it('puts the lines of one order together, sorted by line number', () => {
		const orders = groupByOrder([line('ORD-2026-000102', 2, 'picked'), line('ORD-2026-000102', 1, 'picked')]);

		expect(orders).toHaveLength(1);
		expect(orders[0].lines.map((l) => l.line_number)).toEqual([1, 2]);
	});

	it('keeps the newest-first order of the API', () => {
		const orders = groupByOrder([line('ORD-2026-000103', 1, 'picked'), line('ORD-2026-000101', 1, 'reserved')]);

		expect(orders.map((o) => o.order_number)).toEqual(['ORD-2026-000103', 'ORD-2026-000101']);
	});
});

describe('canSendToPrint and orderStatus', () => {
	it('allows Sent to print while a line is still reserved', () => {
		const [order] = groupByOrder([line('ORD-2026-000101', 1, 'reserved')]);

		expect(canSendToPrint(order)).toBe(true);
		expect(orderStatus(order)).toBe('reserved');
	});

	it('does not allow it once the blanks are picked', () => {
		const [order] = groupByOrder([line('ORD-2026-000102', 1, 'picked'), line('ORD-2026-000102', 2, 'picked')]);

		expect(canSendToPrint(order)).toBe(false);
		expect(orderStatus(order)).toBe('picked');
	});

	it('does not allow it for a released order', () => {
		const [order] = groupByOrder([line('ORD-2026-000104', 1, 'released')]);

		expect(canSendToPrint(order)).toBe(false);
		expect(orderStatus(order)).toBe('released');
	});
});

describe('formatPrice', () => {
	it('turns whole cents into euros', () => {
		expect(formatPrice(1295)).toMatch(/12,95/);
	});
});
