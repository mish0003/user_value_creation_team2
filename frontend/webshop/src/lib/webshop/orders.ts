import { api, GATEWAY_URL } from '#lib/api.js';
import { authHeader, type Customer, type LoginReason } from './auth';
import type { Shortfall } from './cart';

// One product as the warehouse API returns it (contracts.md, section 5.1)
export type Product = {
	sku: string;
	name: string;
	size: string | null;
	colour: string | null;
	unit_price_cents: number;
	available_quantity: number;
	// Optional product photo. The warehouse does not send one yet; the shop then shows a placeholder.
	image_url?: string | null;
};

// The delivery address (the Address object from contracts.md, section 2)
export type Address = {
	recipient_name: string;
	street: string;
	house_number: string;
	postal_code: string;
	city: string;
	country: string;
};

// One order line as the order page sends it: a product, a quantity, and an optional photo and/or text (US-WS-05)
export type OrderLineInput = {
	sku: string;
	quantity: number;
	photo_file: string | null;
	text: string | null;
};

// What the order page sends to POST /api/orders/review and POST /api/orders (US-WS-04)
export type OrderForm = {
	lines: OrderLineInput[];
	delivery_address: Address;
	phone: string; // so Gifts for You can reach the customer about this order
	required_delivery_date: string; // YYYY-MM-DD, or empty for the promised date
};

// One line of the summary the customer checks before confirming
export type ReviewLine = {
	line_number: number;
	sku: string;
	name: string;
	size: string | null;
	colour: string | null;
	quantity: number;
	unit_price_cents: number;
	line_total_cents: number;
	photo_file: string | null;
	text: string | null;
};

// The summary from POST /api/orders/review (US-WS-07: both dates are shown before confirming)
export type OrderReview = {
	customer_type: 'B2C' | 'B2B';
	lines: ReviewLine[];
	total_cents: number;
	delivery_address: Address;
	phone: string;
	promised_delivery_date: string;
	required_delivery_date: string;
};

// A placed order as POST /api/orders returns it
export type PlacedOrder = {
	order_number: string;
	promised_delivery_date: string;
	required_delivery_date: string;
	lines: { line_number: number; sku: string; quantity: number; unit_price_cents: number }[];
};

// What the page shows after "Review order"
export type ReviewOutcome =
	| { kind: 'review'; review: OrderReview }
	| { kind: 'shortage'; message: string; shortfalls: Shortfall[] }
	| { kind: 'error'; message: string; loginRequired?: LoginReason };

// What the page shows after "Confirm order".
// no_longer_available: someone else bought the stock while the customer was ordering (US-WS-09).
// loginRequired is set when the web shop refused the token: the page then sends the customer to the login page.
export type PlaceOrderOutcome =
	| { kind: 'success' | 'warning'; message: string; order: PlacedOrder }
	| { kind: 'no_longer_available'; message: string; shortfalls: Shortfall[] }
	| { kind: 'error'; message: string; loginRequired?: LoginReason };

// The form starts with the logged-in customer's name as recipient and the Netherlands as country
export function emptyAddress(recipientName = ''): Address {
	return { recipient_name: recipientName, street: '', house_number: '', postal_code: '', city: '', country: 'NL' };
}

// The order form filled in with the customer's name and the address they saved when registering.
// Fields they left empty stay empty; the country is NL when none was saved.
export function addressFor(customer: Customer): Address {
	const saved = customer.address;
	return {
		recipient_name: `${customer.first_name} ${customer.last_name}`,
		street: saved?.street ?? '',
		house_number: saved?.house_number ?? '',
		postal_code: saved?.postal_code ?? '',
		city: saved?.city ?? '',
		country: saved?.country ?? 'NL'
	};
}

// US-WS-03: the products, straight from the warehouse product service. Goes through the API gateway.
export async function loadProducts(): Promise<Product[]> {
	const body = await api('/warehouse/api/products');
	return body.data.products;
}

// US-WS-07: the promised delivery date for an order placed today, and the earliest date the customer may choose
export async function loadDeliveryDates(): Promise<{ promised_delivery_date: string; earliest_required_delivery_date: string }> {
	const body = await api('/webshop/api/orders/delivery-dates');
	return body.data;
}

// A readable product name, e.g. "Mug L, White"
export function productLabel(product: Pick<Product, 'name' | 'size' | 'colour'>): string {
	const details = [product.size, product.colour].filter(Boolean).join(', ');
	return details ? `${product.name} ${details}` : product.name;
}

// US-WS-03: whether a product is in stock, e.g. "In stock (40)" or "Out of stock"
export function stockLabel(product: Product): string {
	return product.available_quantity > 0 ? `In stock (${product.available_quantity})` : 'Out of stock';
}

// "Mug L, White: you asked for 8, only 5 available"
export function shortfallText(shortfall: Shortfall, products: Product[]): string {
	const product = products.find((p) => p.sku === shortfall.sku);
	const name = product ? productLabel(product) : shortfall.sku;
	if (shortfall.available === 0) return `${name}: none available`;
	return `${name}: you asked for ${shortfall.requested}, only ${shortfall.available} available`;
}

// Prices are whole euro cents (contracts.md, section 2): 1295 -> € 12,95
export function formatPrice(cents: number): string {
	return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format(cents / 100);
}

// Shows 2026-12-04 as 04-12-2026
export function formatDate(dateText: string): string {
	const [year, month, day] = dateText.split('-');
	return `${day}-${month}-${year}`;
}

type Answer = { ok: true; body: any } | { ok: false; status: number; error: any } | { ok: false; status: 0; error: null };

// Sends the order to the web shop. We use fetch here instead of api(), because we need the error details.
// Only a logged-in customer can order (US-WS-02), so the token goes with the request.
async function send(path: string, form: OrderForm, token: string | null, request: typeof fetch): Promise<Answer> {
	try {
		const response = await request(`${GATEWAY_URL}/webshop/api/orders${path}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', ...authHeader(token) },
			body: JSON.stringify(form)
		});
		const body = await response.json().catch(() => null);
		return response.ok ? { ok: true, body } : { ok: false, status: response.status, error: body?.error ?? null };
	} catch {
		return { ok: false, status: 0, error: null };
	}
}

// The errors that "Review order" and "Confirm order" handle the same way
function commonError(status: number, error: any): { kind: 'error'; message: string; loginRequired?: LoginReason } {
	if (status === 0) {
		return { kind: 'error', message: `The web shop could not be reached. Is the API gateway running on ${GATEWAY_URL}?` };
	}
	if (status === 401) {
		// TOKEN_EXPIRED: the 7 days are over. Otherwise the token is missing, invalid or logged out.
		return {
			kind: 'error',
			message: error?.message ?? 'Please log in to continue.',
			loginRequired: error?.code === 'TOKEN_EXPIRED' ? 'expired' : 'login'
		};
	}
	if (error?.code === 'VALIDATION_ERROR' && Array.isArray(error.details) && error.details.length > 0) {
		const fields = error.details.map((d: { field: string; message: string }) => `${d.field}: ${d.message}`).join('; ');
		return { kind: 'error', message: `${error.message ?? 'Please check the form'} (${fields}).` };
	}
	return { kind: 'error', message: error?.message ?? `The web shop answered ${status}.` };
}

// "Review order" (US-WS-07, US-WS-08): the web shop checks the order and the stock, and reserves nothing.
export async function reviewOrder(form: OrderForm, token: string | null, request: typeof fetch = fetch): Promise<ReviewOutcome> {
	const answer = await send('/review', form, token, request);
	if (answer.ok) return { kind: 'review', review: answer.body.data };
	if (answer.error?.code === 'INSUFFICIENT_STOCK') {
		return { kind: 'shortage', message: 'There is not enough stock for your order.', shortfalls: answer.error.details ?? [] };
	}
	return commonError(answer.status, answer.error);
}

// "Confirm order" (US-WS-04, US-WS-09): the warehouse reserves the stock and the web shop stores the order.
export async function placeOrder(form: OrderForm, token: string | null, request: typeof fetch = fetch): Promise<PlaceOrderOutcome> {
	const answer = await send('', form, token, request);
	if (!answer.ok) {
		if (answer.error?.code === 'INSUFFICIENT_STOCK') {
			return { kind: 'no_longer_available', message: 'No longer available', shortfalls: answer.error.details ?? [] };
		}
		return commonError(answer.status, answer.error);
	}

	const order: PlacedOrder = answer.body.data.order;
	const notDelivered = (answer.body.data.messages as { target: string; delivered: boolean }[]).filter((m) => !m.delivered);
	const placed = `Order ${order.order_number} is placed.`;
	if (notDelivered.length > 0) {
		const names = notDelivered.map((m) => (m.target === 'controltower' ? 'control tower' : m.target));
		const unique = [...new Set(names)].join(' and ');
		return { kind: 'warning', message: `${placed} The ${unique} could not be told yet; the web shop keeps trying automatically.`, order };
	}
	return { kind: 'success', message: placed, order };
}

// Where an order is, from the control tower (US-WS-10). available is false when the control tower could not be
// reached; status is null when it does not know the order yet.
export type OrderTracking = {
	available: boolean;
	status: string | null;
	open_exceptions: string[];
	promised_delivery_date: string | null;
	last_update_at: string | null;
};

// One of the customer's own orders (GET /api/orders and GET /api/orders/{order_number})
export type MyOrder = {
	order_number: string;
	customer_type: 'B2C' | 'B2B';
	recipient_name: string;
	city: string;
	required_delivery_date: string;
	promised_delivery_date: string;
	created_at: string;
	lines: { line_number: number; sku: string; quantity: number; unit_price_cents: number; photo_file: string | null; text: string | null }[];
	tracking: OrderTracking;
	delivery_address?: Address;
};

export type MyOrdersOutcome<T> =
	| { ok: true; value: T }
	| { ok: false; message: string; loginRequired?: LoginReason; notFound?: boolean };

async function getMine(path: string, token: string | null, request: typeof fetch) {
	try {
		const response = await request(`${GATEWAY_URL}/webshop/api/orders${path}`, { headers: authHeader(token) });
		const body = await response.json().catch(() => null);
		return { status: response.status, body };
	} catch {
		return { status: 0, body: null };
	}
}

function failure(status: number, error: any): { ok: false; message: string; loginRequired?: LoginReason; notFound?: boolean } {
	if (status === 0) return { ok: false, message: `The web shop could not be reached. Is the API gateway running on ${GATEWAY_URL}?` };
	if (status === 401) {
		return { ok: false, message: error?.message ?? 'Please log in to continue.', loginRequired: error?.code === 'TOKEN_EXPIRED' ? 'expired' : 'login' };
	}
	if (status === 404) return { ok: false, message: 'This order could not be found.', notFound: true };
	return { ok: false, message: error?.message ?? `The web shop answered ${status}.` };
}

// US-WS-10: the logged-in customer's own orders, newest first, each with its status from the control tower
export async function loadMyOrders(token: string | null, request: typeof fetch = fetch): Promise<MyOrdersOutcome<MyOrder[]>> {
	const { status, body } = await getMine('', token, request);
	return status === 200 ? { ok: true, value: body.data.orders } : failure(status, body?.error);
}

// US-WS-10: one of the customer's own orders, with its lines, both dates, the address and its status
export async function loadMyOrder(orderNumber: string, token: string | null, request: typeof fetch = fetch): Promise<MyOrdersOutcome<MyOrder>> {
	const { status, body } = await getMine(`/${encodeURIComponent(orderNumber)}`, token, request);
	return status === 200 ? { ok: true, value: body.data.order } : failure(status, body?.error);
}

// The total of a placed order in cents
export function orderTotalCents(order: Pick<MyOrder, 'lines'>): number {
	return order.lines.reduce((total, line) => total + line.quantity * line.unit_price_cents, 0);
}

