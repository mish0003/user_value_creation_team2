import { GATEWAY_URL } from '#lib/api.js';
import { SOMETHING_WRONG } from './messages';

// The logged-in customer as the web shop API returns it (login, register, GET /api/auth/me)
export type Customer = {
	email: string;
	first_name: string;
	last_name: string;
	account_type: 'personal' | 'business';
	company_name: string | null;
	customer_type: 'B2C' | 'B2B';
	address: SavedAddress;
};

// The optional address a customer saved when registering. Every field can be null.
export type SavedAddress = {
	street: string | null;
	house_number: string | null;
	postal_code: string | null;
	city: string | null;
	country: string | null;
};

// What register and login return: a signed JWT that lasts 7 days, and the customer
export type LoginResult = {
	token: string;
	expires_at: string; // ISO 8601
	customer: Customer;
};

// What the registration form sends (US-WS-01)
export type RegisterForm = {
	first_name: string;
	last_name: string;
	email: string;
	password: string;
	account_type: 'personal' | 'business';
	company_name: string;
	// Optional address: fills in the order form later
	street: string;
	house_number: string;
	postal_code: string;
	city: string;
	country: string;
};

// What a form shows after submitting: the login, or a message with the fields to fix
export type AuthOutcome =
	| { ok: true; login: LoginResult }
	| { ok: false; message: string; fields: Record<string, string> };

// Why the customer is sent to the login page: their token expired, or they are not logged in yet
export type LoginReason = 'expired' | 'login';

const AUTH_URL = `${GATEWAY_URL}/webshop/api/auth`;

export const MIN_PASSWORD_LENGTH = 8;

// The header that tells the web shop who is logged in
export function authHeader(token: string | null): Record<string, string> {
	return token ? { Authorization: `Bearer ${token}` } : {};
}

// "Jan Bakker (Zeeland Events)" for a business account, "Fiona de Vries" for a personal one
export function displayName(customer: Customer): string {
	const name = `${customer.first_name} ${customer.last_name}`;
	return customer.company_name ? `${name} (${customer.company_name})` : name;
}

// The login page with the reason, and the page to come back to after logging in
export function loginUrl(reason: LoginReason, currentPage: string): string {
	return `/login?reason=${reason}&redirectTo=${encodeURIComponent(currentPage)}`;
}

// Where to go after logging in: back to the page the customer came from, but only to a path inside the web shop,
// so the login page can never send people to another site
export function redirectTarget(redirectTo: string | null): string {
	if (redirectTo !== null && redirectTo.startsWith('/') && !redirectTo.startsWith('//')) {
		return redirectTo;
	}
	return '/';
}

// Checks the registration form in the browser before it is sent (US-WS-01). The API checks the same rules again.
export function checkRegisterForm(form: RegisterForm): Record<string, string> {
	const fields: Record<string, string> = {};
	if (!form.first_name.trim()) fields.first_name = 'Please enter your first name.';
	if (!form.last_name.trim()) fields.last_name = 'Please enter your last name.';
	if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) fields.email = 'Please enter a valid email address.';
	if (form.password.length < MIN_PASSWORD_LENGTH) {
		fields.password = `Your password needs at least ${MIN_PASSWORD_LENGTH} characters.`;
	}
	if (form.account_type === 'business' && !form.company_name.trim()) {
		fields.company_name = 'Please enter the name of your company.';
	}
	const country = form.country.trim();
	if (country !== '' && !/^[A-Za-z]{2}$/.test(country)) {
		fields.country = 'Please enter a 2-letter country code, for example NL.';
	}
	return fields;
}

// An error answer of the web shop API; details names the wrong fields
type ErrorBody = { error?: { message?: string; details?: { field?: string; message: string }[] } } | null;

// Turns an API error into a message and per-field messages for the form
function toFailure(status: number, body: ErrorBody): AuthOutcome {
	const error = body?.error;
	const fields: Record<string, string> = {};
	for (const detail of error?.details ?? []) {
		if (detail?.field) fields[detail.field] = detail.message;
	}
	// From 500 the problem is on our side, and the message of the API is a technical one
	if (status >= 500 || !error?.message) return { ok: false, message: SOMETHING_WRONG, fields: {} };
	return { ok: false, message: error.message, fields };
}

async function send(path: string, payload: unknown, request: typeof fetch): Promise<AuthOutcome> {
	let response: Response;
	try {
		response = await request(`${AUTH_URL}${path}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload)
		});
	} catch {
		return { ok: false, message: SOMETHING_WRONG, fields: {} };
	}
	const body = await response.json().catch(() => null);
	if (!response.ok) return toFailure(response.status, body);
	return { ok: true, login: body.data };
}

// US-WS-01: register and log in straight away. A personal account sends no company name.
export function register(form: RegisterForm, request: typeof fetch = fetch): Promise<AuthOutcome> {
	const payload = {
		...form,
		email: form.email.trim(),
		company_name: form.account_type === 'business' ? form.company_name.trim() : null
	};
	return send('/register', payload, request);
}

// US-WS-02: log in. A failed login shows the API's one general message.
export function login(email: string, password: string, request: typeof fetch = fetch): Promise<AuthOutcome> {
	return send('/login', { email: email.trim(), password }, request);
}

// US-WS-02: log out at the web shop, so the token stops working. Never fails: the browser forgets the token anyway.
export async function logout(token: string | null, request: typeof fetch = fetch): Promise<void> {
	if (!token) return;
	try {
		await request(`${AUTH_URL}/logout`, { method: 'POST', headers: authHeader(token) });
	} catch {
		// The token expires by itself after 7 days
	}
}
