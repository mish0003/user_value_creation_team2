import { describe, expect, it, vi } from 'vitest';
import {
	addressFor,
	emptyAddress,
	formatDate,
	loadMyOrder,
	loadMyOrders,
	orderTotalCents,
	placeOrder,
	productLabel,
	reviewOrder,
	shortfallText,
	stockLabel,
	type OrderForm,
	type Product
} from './orders';
import type { Customer } from './auth';

const address = { ...emptyAddress('Fiona de Vries'), street: 'Edisonweg', house_number: '4', postal_code: '4382 NW', city: 'Vlissingen' };
const form: OrderForm = {
	lines: [{ sku: 'SKU02LW', quantity: 2, photo_file: null, text: 'Happy birthday Mia!' }, { sku: 'SKU07MB', quantity: 1, photo_file: null, text: null }],
	delivery_address: address,
	phone: '+31 6 12345678',
	required_delivery_date: ''
};
const TOKEN = 'good-token';
const mug: Product = { sku: 'SKU02LW', name: 'Mug', size: 'L', colour: 'White', unit_price_cents: 1295, available_quantity: 40 };

function answer(status: number, body: unknown) {
	return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

const order = { order_number: 'ORD-2026-000104', promised_delivery_date: '2026-12-04', required_delivery_date: '2026-12-04', lines: [] };

describe('reviewOrder (US-WS-07, US-WS-08)', () => {
	it('posts the order with every line to the review endpoint, with the login token', async () => {
		const review = { customer_type: 'B2C', lines: [], total_cents: 0, delivery_address: address, phone: '+31 6 12345678', promised_delivery_date: '2026-12-04', required_delivery_date: '2026-12-04' };
		const request = vi.fn().mockReturnValue(answer(200, { data: review }));

		expect(await reviewOrder(form, TOKEN, request)).toEqual({ kind: 'review', review });

		const [url, init] = request.mock.calls[0];
		expect(url).toMatch(/\/webshop\/api\/orders\/review$/);
		expect(JSON.parse(init.body)).toEqual(form);
		expect(init.headers).toMatchObject({ Authorization: 'Bearer good-token' });
	});

	it('returns the available quantity per product when there is not enough stock', async () => {
		const details = [{ sku: 'SKU07MB', requested: 8, available: 5 }];
		const request = vi.fn().mockReturnValue(answer(409, { error: { code: 'INSUFFICIENT_STOCK', message: 'x', details } }));
		expect(await reviewOrder(form, TOKEN, request)).toEqual({ kind: 'shortage', message: 'There is not enough stock for your order.', shortfalls: details });
	});
});

describe('placeOrder (US-WS-04, US-WS-09)', () => {
	it('posts the order with every line to the web shop', async () => {
		const request = vi.fn().mockReturnValue(answer(201, { data: { order, messages: [] } }));
		const outcome = await placeOrder(form, TOKEN, request);

		const [url, init] = request.mock.calls[0];
		expect(url).toMatch(/\/webshop\/api\/orders$/);
		expect(init.method).toBe('POST');
		expect(JSON.parse(init.body)).toEqual(form);
		expect(outcome).toEqual({ kind: 'success', message: 'Order ORD-2026-000104 is placed.', order });
	});

	it('says "No longer available" when someone else bought the stock in the meantime', async () => {
		const details = [{ sku: 'SKU02LW', requested: 2, available: 0 }];
		const request = vi.fn().mockReturnValue(answer(409, { error: { code: 'INSUFFICIENT_STOCK', message: 'No longer available', details } }));
		expect(await placeOrder(form, TOKEN, request)).toEqual({ kind: 'no_longer_available', message: 'No longer available', shortfalls: details });
	});

	it('warns once per partner that could not be told yet', async () => {
		const messages = [
			{ target: 'printing', delivered: false },
			{ target: 'printing', delivered: false },
			{ target: 'controltower', delivered: true }
		];
		const request = vi.fn().mockReturnValue(answer(201, { data: { order, messages } }));
		const outcome = await placeOrder(form, TOKEN, request);
		expect(outcome.kind).toBe('warning');
		expect(outcome.message).toBe('Order ORD-2026-000104 is placed. The printing could not be told yet; the web shop keeps trying automatically.');
	});

	it('asks to log in again when the token has expired', async () => {
		const error = { code: 'TOKEN_EXPIRED', message: 'Your session has ended. Please log in again.' };
		const request = vi.fn().mockReturnValue(answer(401, { error }));
		expect(await placeOrder(form, TOKEN, request)).toEqual({
			kind: 'error',
			message: 'Your session has ended. Please log in again.',
			loginRequired: 'expired'
		});
	});

	it('asks to log in when the token is missing, invalid or logged out', async () => {
		const error = { code: 'TOKEN_MISSING_OR_INVALID', message: 'Please log in to continue.' };
		const request = vi.fn().mockReturnValue(answer(401, { error }));
		const outcome = await placeOrder(form, null, request);
		expect(outcome.kind === 'error' && outcome.loginRequired).toBe('login');
	});

	it('lists the wrong fields of a validation error', async () => {
		const error = { code: 'VALIDATION_ERROR', message: 'Please check the form', details: [{ field: 'lines.1.quantity', message: 'must be at most 1000' }] };
		const request = vi.fn().mockReturnValue(answer(400, { error }));
		expect(await placeOrder(form, TOKEN, request)).toEqual({ kind: 'error', message: 'Please check the form (lines.1.quantity: must be at most 1000).' });
	});

	it('shows a clear message when the gateway cannot be reached', async () => {
		const request = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
		const outcome = await placeOrder(form, TOKEN, request);
		expect(outcome.kind).toBe('error');
		expect(outcome.message).toContain('could not be reached');
	});
});

describe('addressFor', () => {
	const fiona: Customer = {
		email: 'fiona@example.com', first_name: 'Fiona', last_name: 'de Vries',
		account_type: 'personal', company_name: null, customer_type: 'B2C',
		address: { street: 'Edisonweg', house_number: '4', postal_code: '4382 NW', city: 'Vlissingen', country: 'NL' }
	};

	it('fills in the name and the saved address', () => {
		expect(addressFor(fiona)).toEqual({
			recipient_name: 'Fiona de Vries', street: 'Edisonweg', house_number: '4', postal_code: '4382 NW', city: 'Vlissingen', country: 'NL'
		});
	});

	it('leaves fields empty that were not saved, with NL as country', () => {
		const noAddress = { ...fiona, address: { street: null, house_number: null, postal_code: null, city: 'Middelburg', country: null } };
		expect(addressFor(noAddress)).toEqual({
			recipient_name: 'Fiona de Vries', street: '', house_number: '', postal_code: '', city: 'Middelburg', country: 'NL'
		});
	});
});

describe('labels (US-WS-03)', () => {
	it('names a product with its size and colour', () => {
		expect(productLabel(mug)).toBe('Mug L, White');
		expect(productLabel({ name: 'Cap', size: null, colour: 'Red' })).toBe('Cap Red');
		expect(productLabel({ name: 'Card', size: null, colour: null })).toBe('Card');
	});

	it('says whether a product is in stock', () => {
		expect(stockLabel(mug)).toBe('In stock (40)');
		expect(stockLabel({ ...mug, available_quantity: 0 })).toBe('Out of stock');
	});

	it('explains a shortfall with the available quantity (US-WS-08)', () => {
		expect(shortfallText({ sku: 'SKU02LW', requested: 8, available: 5 }, [mug])).toBe('Mug L, White: you asked for 8, only 5 available');
		expect(shortfallText({ sku: 'SKU02LW', requested: 1, available: 0 }, [mug])).toBe('Mug L, White: none available');
		expect(shortfallText({ sku: 'SKU99XX', requested: 1, available: 0 }, [mug])).toBe('SKU99XX: none available');
	});

	it('shows dates as day-month-year', () => {
		expect(formatDate('2026-12-04')).toBe('04-12-2026');
	});
});

describe('my orders (US-WS-10)', () => {
	const myOrder = { order_number: 'ORD-2026-000101', lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 2, unit_price_cents: 1295, photo_file: null, text: null }] };

	it('loads my orders with the login token', async () => {
		const request = vi.fn().mockReturnValue(answer(200, { data: { orders: [myOrder] } }));
		expect(await loadMyOrders(TOKEN, request)).toEqual({ ok: true, value: [myOrder] });
		const [url, init] = request.mock.calls[0];
		expect(url).toMatch(/\/webshop\/api\/orders$/);
		expect(init.headers).toEqual({ Authorization: 'Bearer good-token' });
	});

	it('loads one of my orders', async () => {
		const request = vi.fn().mockReturnValue(answer(200, { data: { order: myOrder } }));
		expect(await loadMyOrder('ORD-2026-000101', TOKEN, request)).toEqual({ ok: true, value: myOrder });
		expect(request.mock.calls[0][0]).toMatch(/\/webshop\/api\/orders\/ORD-2026-000101$/);
	});

	it('says when an order is not found (also another customer\'s order)', async () => {
		const request = vi.fn().mockReturnValue(answer(404, { error: { code: 'NOT_FOUND', message: 'Order not found' } }));
		expect(await loadMyOrder('ORD-2026-000102', TOKEN, request)).toEqual({ ok: false, message: 'This order could not be found.', notFound: true });
	});

	it('asks to log in when the login has ended', async () => {
		const request = vi.fn().mockReturnValue(answer(401, { error: { code: 'TOKEN_EXPIRED', message: 'Your session has ended. Please log in again.' } }));
		expect(await loadMyOrders(TOKEN, request)).toMatchObject({ ok: false, loginRequired: 'expired' });
	});

	it('adds up the total of an order', () => {
		expect(orderTotalCents(myOrder)).toBe(2590);
	});
});
