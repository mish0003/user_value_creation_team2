import { api, GATEWAY_URL } from '#lib/api.js';

// One product as the warehouse API returns it (contracts.md, section 5.1)
export type Product = {
	sku: string;
	name: string;
	size: string | null;
	colour: string | null;
	unit_price_cents: number;
	available_quantity: number;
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

// What the order form sends to POST /api/orders (T16)
export type OrderForm = {
	sku: string;
	quantity: number;
	delivery_address: Address;
	required_delivery_date: string; // YYYY-MM-DD, or empty for the promised date
};

// What the page shows after "Place order"
export type PlaceOrderOutcome = {
	kind: 'success' | 'warning' | 'error';
	message: string;
};

// Login is not built yet: every order is placed by the demo customer Fiona, so the form starts with her address
export const DEMO_ADDRESS: Address = {
	recipient_name: 'Fiona de Vries',
	street: 'Edisonweg',
	house_number: '4',
	postal_code: '4382 NW',
	city: 'Vlissingen',
	country: 'NL',
};

// The products for the dropdown, straight from the warehouse. Goes through the API gateway: /warehouse/... -> warehouse.
export async function loadProducts(): Promise<Product[]> {
	const body = await api('/warehouse/api/products');
	return body.data.products;
}

// A readable product name for the dropdown, e.g. "Mug L, White"
export function productLabel(product: Product): string {
	const details = [product.size, product.colour].filter(Boolean).join(', ');
	return details ? `${product.name} ${details}` : product.name;
}

// The "Place order" button. We use fetch here instead of api(), because we need the error details from the answer.
export async function placeOrder(form: OrderForm, request: typeof fetch = fetch): Promise<PlaceOrderOutcome> {
	let response: Response;
	try {
		response = await request(`${GATEWAY_URL}/webshop/api/orders`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(form),
		});
	} catch {
		return { kind: 'error', message: `The web shop could not be reached. Is the API gateway running on ${GATEWAY_URL}?` };
	}
	const body = await response.json().catch(() => null);

	if (!response.ok) {
		const error = body?.error;
		if (error?.code === 'INSUFFICIENT_STOCK') {
			// contracts.md, section 4: show the available quantity
			const line = error.details?.find((d: { sku: string }) => d.sku === form.sku) ?? error.details?.[0];
			const available = line?.available ?? 0;
			return { kind: 'error', message: `Not enough stock: only ${available} available. Lower the quantity and try again.` };
		}
		if (error?.code === 'VALIDATION_ERROR' && Array.isArray(error.details) && error.details.length > 0) {
			const fields = error.details.map((d: { field: string; message: string }) => `${d.field}: ${d.message}`).join('; ');
			return { kind: 'error', message: `Please check the form (${fields}).` };
		}
		return { kind: 'error', message: error?.message ?? `${response.status} ${response.statusText}` };
	}

	const order = body.data.order;
	const notDelivered = (body.data.messages as { target: string; delivered: boolean }[]).filter((m) => !m.delivered);
	const placed = `Order ${order.order_number} is placed. Promised delivery: ${order.promised_delivery_date}.`;
	if (notDelivered.length > 0) {
		const names = notDelivered.map((m) => (m.target === 'controltower' ? 'control tower' : m.target)).join(' and ');
		return { kind: 'warning', message: `${placed} The ${names} could not be told yet; the web shop keeps trying automatically.` };
	}
	return { kind: 'success', message: placed };
}
