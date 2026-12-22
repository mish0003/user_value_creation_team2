import { describe, expect, it, vi } from 'vitest';
import {
	authHeader,
	checkRegisterForm,
	displayName,
	login,
	loginUrl,
	logout,
	redirectTarget,
	register,
	type Customer,
	type RegisterForm
} from './auth';

function answer(status: number, body: unknown) {
	return Promise.resolve(new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

const fiona: Customer = {
	email: 'fiona@example.com', first_name: 'Fiona', last_name: 'de Vries',
	account_type: 'personal', company_name: null, customer_type: 'B2C',
	address: { street: null, house_number: null, postal_code: null, city: null, country: null }
};
const jan: Customer = {
	email: 'orders@zeelandevents.example', first_name: 'Jan', last_name: 'Bakker',
	account_type: 'business', company_name: 'Zeeland Events', customer_type: 'B2B',
	address: { street: null, house_number: null, postal_code: null, city: null, country: null }
};
const loginResult = { token: 't1', expires_at: '2026-12-10T10:00:00.000Z', customer: fiona };

const personalForm: RegisterForm = {
	first_name: 'Fiona', last_name: 'de Vries', email: ' fiona@example.com ', password: 'supersecret1',
	account_type: 'personal', company_name: 'left over from switching',
	street: '', house_number: '', postal_code: '', city: '', country: 'NL'
};

describe('checkRegisterForm (US-WS-01)', () => {
	it('accepts a complete personal form', () => {
		expect(checkRegisterForm(personalForm)).toEqual({});
	});

	it('asks for every missing field', () => {
		const fields = checkRegisterForm({ ...personalForm, first_name: ' ', last_name: '', email: 'fiona', password: 'short' });
		expect(Object.keys(fields).sort()).toEqual(['email', 'first_name', 'last_name', 'password']);
		expect(fields.password).toBe('Your password needs at least 8 characters.');
	});

	it('requires a company name for a business account only', () => {
		expect(checkRegisterForm({ ...personalForm, account_type: 'business', company_name: ' ' })).toEqual({
			company_name: 'Please enter the name of your company.'
		});
		expect(checkRegisterForm({ ...personalForm, account_type: 'personal', company_name: '' })).toEqual({});
	});

	it('leaves the address optional, but a filled-in country must be a 2-letter code', () => {
		expect(checkRegisterForm({ ...personalForm, country: '' })).toEqual({});
		expect(checkRegisterForm({ ...personalForm, street: 'Edisonweg', city: 'Vlissingen', country: 'be' })).toEqual({});
		expect(checkRegisterForm({ ...personalForm, country: 'Netherlands' })).toEqual({
			country: 'Please enter a 2-letter country code, for example NL.'
		});
	});
});

describe('register (US-WS-01)', () => {
	it('posts the form through the gateway, without a company name for a personal account', async () => {
		const request = vi.fn().mockReturnValue(answer(201, { data: loginResult }));

		const outcome = await register(personalForm, request);

		const [url, init] = request.mock.calls[0];
		expect(url).toMatch(/\/webshop\/api\/auth\/register$/);
		expect(JSON.parse(init.body)).toEqual({ ...personalForm, email: 'fiona@example.com', company_name: null });
		expect(outcome).toEqual({ ok: true, login: loginResult });
	});

	it('shows which field is wrong, e.g. an email address that is already registered', async () => {
		const error = {
			code: 'DUPLICATE',
			message: 'There is already an account with this email address. Please log in.',
			details: [{ field: 'email', message: 'There is already an account with this email address.' }]
		};
		const request = vi.fn().mockReturnValue(answer(409, { error }));

		expect(await register(personalForm, request)).toEqual({
			ok: false, message: error.message, fields: { email: 'There is already an account with this email address.' }
		});
	});
});

describe('login (US-WS-02)', () => {
	it('returns the token, its expiry and the customer on success', async () => {
		const request = vi.fn().mockReturnValue(answer(200, { data: { ...loginResult, customer: jan } }));
		expect(await login('orders@zeelandevents.example ', 'supersecret1', request)).toEqual({
			ok: true, login: { ...loginResult, customer: jan }
		});
		const [url, init] = request.mock.calls[0];
		expect(url).toMatch(/\/webshop\/api\/auth\/login$/);
		expect(JSON.parse(init.body)).toEqual({ email: 'orders@zeelandevents.example', password: 'supersecret1' });
	});

	it('shows the one general message of the API when the login fails', async () => {
		const error = { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' };
		const request = vi.fn().mockReturnValue(answer(401, { error }));
		expect(await login('x@example.com', 'wrong', request)).toEqual({ ok: false, message: error.message, fields: {} });
	});

	it('shows a clear message when the gateway cannot be reached', async () => {
		const request = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
		const outcome = await login('x@example.com', 'y', request);
		expect(outcome.ok).toBe(false);
		expect(!outcome.ok && outcome.message).toBe('Something went wrong. Please try again in a few minutes.');
	});
});

describe('logout (US-WS-02)', () => {
	it('sends the token to the logout endpoint, so the web shop ends the session', async () => {
		const request = vi.fn().mockReturnValue(answer(204, null));
		await logout('t1', request);
		const [url, init] = request.mock.calls[0];
		expect(url).toMatch(/\/webshop\/api\/auth\/logout$/);
		expect(init.headers).toEqual({ Authorization: 'Bearer t1' });
	});

	it('sends nothing without a token, and does not fail when the web shop is down', async () => {
		const request = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
		await logout(null, request);
		expect(request).not.toHaveBeenCalled();
		await expect(logout('t1', request)).resolves.toBeUndefined();
	});
});

describe('login redirects', () => {
	it('builds the login link with the reason and the page to come back to', () => {
		expect(loginUrl('expired', '/orders?page=2')).toBe('/login?reason=expired&redirectTo=%2Forders%3Fpage%3D2');
	});

	it('only goes back to a path inside the web shop', () => {
		expect(redirectTarget('/orders')).toBe('/orders');
		expect(redirectTarget(null)).toBe('/');
		expect(redirectTarget('https://evil.example')).toBe('/');
		expect(redirectTarget('//evil.example')).toBe('/');
	});
});

describe('helpers', () => {
	it('builds the Authorization header only when there is a token', () => {
		expect(authHeader('t1')).toEqual({ Authorization: 'Bearer t1' });
		expect(authHeader(null)).toEqual({});
	});

	it('shows the company name for a business account', () => {
		expect(displayName(fiona)).toBe('Fiona de Vries');
		expect(displayName(jan)).toBe('Jan Bakker (Zeeland Events)');
	});
});
