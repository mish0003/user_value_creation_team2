import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	loadReturnLines,
	notReturnableReason,
	registerReturns,
	returnFormLines,
	returnLinesError,
	returnOutcomeMessage,
	type ReturnLine
} from './returns.js';

// ORD-2026-000102: line 1 = 5 mugs shipped, 1 already returned; line 2 never shipped
const shipped: ReturnLine = { line_number: 1, sku: 'SKU02LW', status: 'picked', quantity_shipped: 5, quantity_returned: 1, returnable_quantity: 4 };
const reserved: ReturnLine = { line_number: 2, sku: 'SKU01MW', status: 'reserved', quantity_shipped: 0, quantity_returned: 0, returnable_quantity: 0 };

afterEach(() => {
	vi.unstubAllGlobals();
});

// US-WH-11: "For each returned product, I choose 'Sellable' or 'Written off'"
describe('returnFormLines', () => {
	it('starts every line at 0 returned and Sellable', () => {
		expect(returnFormLines([shipped])).toEqual([{ ...shipped, quantity: 0, condition: 'SELLABLE' }]);
	});
});

describe('notReturnableReason', () => {
	it('explains why a line cannot come back', () => {
		expect(notReturnableReason(reserved)).toBe('Never shipped');
		expect(notReturnableReason({ ...shipped, returnable_quantity: 0 })).toBe('Everything already returned');
		expect(notReturnableReason(shipped)).toBeNull();
	});
});

describe('returnLinesError', () => {
	it('accepts a quantity up to what can still come back', () => {
		expect(returnLinesError([{ ...shipped, quantity: 4, condition: 'SELLABLE' }])).toBeNull();
	});

	it('refuses more than can still come back', () => {
		expect(returnLinesError([{ ...shipped, quantity: 5, condition: 'SELLABLE' }]))
			.toBe('Only 4 of SKU02LW (line 1) can still be returned.');
	});

	it('refuses a negative or broken quantity', () => {
		expect(returnLinesError([{ ...shipped, quantity: -1, condition: 'SELLABLE' }]))
			.toBe('The returned quantity of SKU02LW must be a whole number of 0 or more.');
	});

	it('refuses a return where nothing came back', () => {
		expect(returnLinesError(returnFormLines([shipped]))).toBe('Enter how many came back for at least one line.');
	});
});

describe('returnOutcomeMessage', () => {
	it('lists what came back and says sellable products are back in stock', () => {
		expect(returnOutcomeMessage('ORD-2026-000102', [{ ...shipped, quantity: 2, condition: 'SELLABLE' }]))
			.toBe('Returns for ORD-2026-000102 registered: 2 × SKU02LW sellable. Sellable products are back in the available stock.');
	});

	it('says nothing about stock when everything was written off', () => {
		expect(returnOutcomeMessage('ORD-2026-000102', [{ ...shipped, quantity: 1, condition: 'WRITTEN_OFF' }]))
			.toBe('Returns for ORD-2026-000102 registered: 1 × SKU02LW written off.');
	});
});

describe('loadReturnLines', () => {
	it('loads the lines of the order', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { lines: [shipped] } }), { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);

		expect(await loadReturnLines('ORD-2026-000102')).toEqual({ lines: [shipped] });
		expect(fetchMock.mock.calls[0][0]).toMatch(/\/warehouse\/api\/orders\/ORD-2026-000102\/returns$/);
	});

	it('shows the warehouse message for an order without reservations', async () => {
		const notFound = { error: { code: 'NOT_FOUND', message: 'Order ORD-2026-000999 has no reservations' } };
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(notFound), { status: 404 })));

		expect(await loadReturnLines('ORD-2026-000999')).toEqual({ error: 'Order ORD-2026-000999 has no reservations' });
	});
});

describe('registerReturns', () => {
	it('sends only the lines of which something came back, with their condition', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: {} }), { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		const lines = [
			{ ...shipped, quantity: 1, condition: 'WRITTEN_OFF' as const },
			{ ...reserved, quantity: 0, condition: 'SELLABLE' as const }
		];

		const outcome = await registerReturns('ORD-2026-000102', lines, ' Jan de Vries ');

		expect(fetchMock.mock.calls[0][1].method).toBe('POST');
		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
			data: { lines: [{ line_number: 1, quantity: 1, condition: 'WRITTEN_OFF' }], operator_id: 'Jan de Vries' }
		});
		expect(outcome.kind).toBe('success');
	});

	it('shows the warehouse error when the return is refused', async () => {
		const refused = { error: { code: 'VALIDATION_ERROR', message: 'Line 1 of ORD-2026-000102 (SKU02LW): only 4 can still be returned' } };
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(refused), { status: 400 })));

		const outcome = await registerReturns('ORD-2026-000102', [{ ...shipped, quantity: 9, condition: 'SELLABLE' }], '');

		expect(outcome).toEqual({ kind: 'error', message: 'Line 1 of ORD-2026-000102 (SKU02LW): only 4 can still be returned' });
	});
});
