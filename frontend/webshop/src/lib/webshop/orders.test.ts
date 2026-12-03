import { describe, expect, it, vi } from 'vitest';
import { addressFor, emptyAddress, placeOrder, productLabel, type OrderForm } from './orders';
import type { Customer } from './auth';

const address = { ...emptyAddress('Fiona de Vries'), street: 'Edisonweg', house_number: '4', postal_code: '4382 NW', city: 'Vlissingen' };
const form: OrderForm = { sku: 'SKU02LW', quantity: 2, delivery_address: address, required_delivery_date: '' };
const TOKEN = 'good-token';

function answer(status: number, body: unknown) {
	return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

const placed = { order: { order_number: 'ORD-2026-000104', promised_delivery_date: '2026-12-04' } };

describe('placeOrder', () => {
	it('posts the form to the web shop through the gateway', async () => {
		const request = vi.fn().mockReturnValue(answer(201, { data: { ...placed, messages: [] } }));
		await placeOrder(form, TOKEN, request);
		const [url, init] = request.mock.calls[0];
		expect(url).toMatch(/\/webshop\/api\/orders$/);
		expect(init.method).toBe('POST');
		expect(JSON.parse(init.body)).toEqual(form);
	});

	it('sends the login token, so the order is placed for the logged-in customer (US-WS-02)', async () => {
		const request = vi.fn().mockReturnValue(answer(201, { data: { ...placed, messages: [] } }));
		await placeOrder(form, TOKEN, request);
		expect(request.mock.calls[0][1].headers).toMatchObject({ Authorization: 'Bearer good-token' });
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
		expect((await placeOrder(form, null, request)).loginRequired).toBe('login');
	});

	it('reports success when printing and the control tower got their message', async () => {
		const messages = [{ target: 'printing', delivered: true }, { target: 'controltower', delivered: true }];
		const request = vi.fn().mockReturnValue(answer(201, { data: { ...placed, messages } }));
		expect(await placeOrder(form, TOKEN, request)).toEqual({
			kind: 'success',
			message: 'Order ORD-2026-000104 is placed. Promised delivery: 2026-12-04.'
		});
	});

	it('warns when a partner could not be told yet', async () => {
		const messages = [{ target: 'printing', delivered: false }, { target: 'controltower', delivered: true }];
		const request = vi.fn().mockReturnValue(answer(201, { data: { ...placed, messages } }));
		const outcome = await placeOrder(form, TOKEN, request);
		expect(outcome.kind).toBe('warning');
		expect(outcome.message).toContain('The printing could not be told yet');
	});

	it('shows the available quantity on too little stock', async () => {
		const error = { code: 'INSUFFICIENT_STOCK', message: 'Not enough stock', details: [{ sku: 'SKU02LW', requested: 2, available: 1 }] };
		const request = vi.fn().mockReturnValue(answer(409, { error }));
		expect(await placeOrder(form, TOKEN, request)).toEqual({
			kind: 'error',
			message: 'Not enough stock: only 1 available. Lower the quantity and try again.'
		});
	});

	it('lists the wrong fields on a validation error', async () => {
		const error = { code: 'VALIDATION_ERROR', message: 'x', details: [{ field: 'quantity', message: 'must be at least 1' }] };
		const request = vi.fn().mockReturnValue(answer(400, { error }));
		expect((await placeOrder(form, TOKEN, request)).message).toBe('Please check the form (quantity: must be at least 1).');
	});

	it('shows the error message when the warehouse is down', async () => {
		const error = { code: 'WAREHOUSE_UNAVAILABLE', message: 'The warehouse could not be reached: fetch failed' };
		const request = vi.fn().mockReturnValue(answer(502, { error }));
		expect(await placeOrder(form, TOKEN, request)).toEqual({ kind: 'error', message: error.message });
	});

	it('shows a clear message when the gateway cannot be reached', async () => {
		const request = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
		expect((await placeOrder(form, TOKEN, request)).message).toContain('could not be reached');
	});
});

describe('emptyAddress', () => {
	it('starts with the recipient name and the Netherlands', () => {
		expect(emptyAddress('Fiona de Vries')).toEqual({
			recipient_name: 'Fiona de Vries', street: '', house_number: '', postal_code: '', city: '', country: 'NL'
		});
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

describe('productLabel', () => {
	it('adds size and colour when the product has them', () => {
		expect(productLabel({ sku: 'SKU02LW', name: 'Mug', size: 'L', colour: 'White', unit_price_cents: 1295, available_quantity: 1 })).toBe('Mug L, White');
		expect(productLabel({ sku: 'SKU09', name: 'Card', size: null, colour: null, unit_price_cents: 295, available_quantity: 1 })).toBe('Card');
	});
});
