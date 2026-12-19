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
import { ORDER_NOT_FOUND, ORDER_UNSURE, SOMETHING_WRONG } from './messages';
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
		expect(await reviewOrder(form, TOKEN, request)).toEqual({ kind: 'shortage', shortfalls: details });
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
		expect(outcome).toEqual({ kind: 'success', order });
	});

	it('returns what is left when someone else bought the stock in the meantime', async () => {
		const details = [{ sku: 'SKU02LW', requested: 2, available: 0 }];
		const request = vi.fn().mockReturnValue(answer(409, { error: { code: 'INSUFFICIENT_STOCK', message: 'No longer available', details } }));
		expect(await placeOrder(form, TOKEN, request)).toEqual({ kind: 'no_longer_available', shortfalls: details });
	});

	it('does not bother the customer with a partner that could not be told yet', async () => {
		const messages = [
			{ target: 'printing', delivered: false },
			{ target: 'printing', delivered: false },
			{ target: 'controltower', delivered: true }
		];
		const request = vi.fn().mockReturnValue(answer(201, { data: { order, messages } }));
		expect(await placeOrder(form, TOKEN, request)).toEqual({ kind: 'success', order });
	});

	it('asks to log in again when the token has expired', async () => {
		const error = { code: 'TOKEN_EXPIRED', message: 'Your session has ended. Please log in again.' };
		const request = vi.fn().mockReturnValue(answer(401, { error }));
		expect(await placeOrder(form, TOKEN, request)).toMatchObject({ kind: 'error', loginRequired: 'expired' });
	});

	it('asks to log in when the token is missing, invalid or logged out', async () => {
		const error = { code: 'TOKEN_MISSING_OR_INVALID', message: 'Please log in to continue.' };
		const request = vi.fn().mockReturnValue(answer(401, { error }));
		const outcome = await placeOrder(form, null, request);
		expect(outcome.kind === 'error' && outcome.loginRequired).toBe('login');
	});

	it('says in normal words which fields are wrong', async () => {
		const error = { code: 'VALIDATION_ERROR', message: 'Please check the form', details: [{ field: 'lines.1.quantity', message: 'must be at least 1' }] };
		const request = vi.fn().mockReturnValue(answer(400, { error }));
		expect(await placeOrder(form, TOKEN, request)).toEqual({
			kind: 'error',
			message: 'Check the quantity of your gifts.'
		});
	});

	it('asks to check My orders when it is not clear whether the order was placed', async () => {
		const lost = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
		expect(await placeOrder(form, TOKEN, lost)).toEqual({ kind: 'error', message: ORDER_UNSURE });
		const crashed = vi.fn().mockReturnValue(answer(500, { error: { code: 'INTERNAL_ERROR', message: 'x' } }));
		expect(await placeOrder(form, TOKEN, crashed)).toEqual({ kind: 'error', message: ORDER_UNSURE });
	});

	it('asks to try again when the warehouse cannot be reached, because nothing was ordered', async () => {
		const error = { code: 'WAREHOUSE_UNAVAILABLE', message: 'The warehouse could not be reached: fetch failed' };
		const request = vi.fn().mockReturnValue(answer(502, { error }));
		expect(await placeOrder(form, TOKEN, request)).toEqual({ kind: 'error', message: SOMETHING_WRONG });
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
		expect(shortfallText({ sku: 'SKU02LW', requested: 8, available: 5 }, [mug])).toBe('We only have 5 of Mug L, White.');
		expect(shortfallText({ sku: 'SKU02LW', requested: 1, available: 0 }, [mug])).toBe('Mug L, White is out of stock. New stock can take up to 3 weeks.');
		expect(shortfallText({ sku: 'SKU99XX', requested: 1, available: 0 }, [mug])).toBe('SKU99XX is out of stock. New stock can take up to 3 weeks.');
	});

	it('says "no longer available" when someone else bought the stock in the meantime (US-WS-09)', () => {
		expect(shortfallText({ sku: 'SKU02LW', requested: 1, available: 0 }, [mug], true)).toBe('Mug L, White is no longer available.');
		expect(shortfallText({ sku: 'SKU02LW', requested: 2, available: 1 }, [mug], true)).toBe('Mug L, White is no longer available in this quantity. There is 1 left.');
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
		expect(await loadMyOrder('ORD-2026-000102', TOKEN, request)).toEqual({ ok: false, message: ORDER_NOT_FOUND, notFound: true });
	});

	it('asks to log in when the login has ended', async () => {
		const request = vi.fn().mockReturnValue(answer(401, { error: { code: 'TOKEN_EXPIRED', message: 'Your session has ended. Please log in again.' } }));
		expect(await loadMyOrders(TOKEN, request)).toMatchObject({ ok: false, loginRequired: 'expired' });
	});

	it('adds up the total of an order', () => {
		expect(orderTotalCents(myOrder)).toBe(2590);
	});
});
