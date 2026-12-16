import type { Product } from './orders';

// One line in the customer's order before it is placed (US-WS-04): a product, its quantity and,
// optionally, a photo and/or a text to print on it (US-WS-05). The same product can be on two lines,
// e.g. two mugs with a different photo, so every line has its own id.
export type CartLine = {
	id: string;
	sku: string;
	quantity: number;
	photo_file: string | null; // the name POST /api/uploads gave the photo
	text: string;
};

// A product that cannot be delivered in the requested amount
export type Shortfall = {
	sku: string;
	requested: number;
	available: number;
};

export const MAX_TEXT_LENGTH = 200;

let lastId = 0;

// A new id for an order line; unique within this browser
export function newLineId(): string {
	lastId += 1;
	return `${Date.now().toString(36)}-${lastId}`;
}

export function isPersonalised(line: CartLine): boolean {
	return line.photo_file !== null || line.text.trim() !== '';
}

// Adds a product to the order. When the same product is already on a line without photo or text,
// the quantities are added up; otherwise the product gets a line of its own.
export function addToCart(lines: CartLine[], sku: string, quantity: number, id = newLineId()): CartLine[] {
	const amount = Math.max(1, Math.floor(quantity));
	const plain = lines.find((line) => line.sku === sku && !isPersonalised(line));
	if (plain) {
		return lines.map((line) => (line === plain ? { ...line, quantity: line.quantity + amount } : line));
	}
	return [...lines, { id, sku, quantity: amount, photo_file: null, text: '' }];
}

// Changes the quantity of one line; a quantity below 1 becomes 1 (removing is a separate button)
export function setQuantity(lines: CartLine[], id: string, quantity: number): CartLine[] {
	const amount = Number.isFinite(quantity) ? Math.max(1, Math.floor(quantity)) : 1;
	return lines.map((line) => (line.id === id ? { ...line, quantity: amount } : line));
}

// US-WS-05: the photo of a line can be replaced or removed (null) until the order is confirmed
export function setPhoto(lines: CartLine[], id: string, photoFile: string | null): CartLine[] {
	return lines.map((line) => (line.id === id ? { ...line, photo_file: photoFile } : line));
}

// US-WS-05: the text of a line, at most 200 characters
export function setText(lines: CartLine[], id: string, text: string): CartLine[] {
	return lines.map((line) => (line.id === id ? { ...line, text: text.slice(0, MAX_TEXT_LENGTH) } : line));
}

export function removeLine(lines: CartLine[], id: string): CartLine[] {
	return lines.filter((line) => line.id !== id);
}

// The number of items for the "Your order (3)" link
export function itemCount(lines: CartLine[]): number {
	return lines.reduce((total, line) => total + line.quantity, 0);
}

// The total price in cents, with the current warehouse prices. Lines of unknown products count as 0.
export function cartTotalCents(lines: CartLine[], products: Product[]): number {
	const priceBySku = new Map(products.map((p) => [p.sku, p.unit_price_cents]));
	return lines.reduce((total, line) => total + line.quantity * (priceBySku.get(line.sku) ?? 0), 0);
}

// US-WS-08: the products asking for more than the warehouse has, with the lines of one product added up.
// Shown on the order page before the customer can continue; the web shop checks again when reviewing.
export function cartShortfalls(lines: CartLine[], products: Product[]): Shortfall[] {
	const availableBySku = new Map(products.map((p) => [p.sku, p.available_quantity]));
	const requestedBySku = new Map<string, number>();
	for (const line of lines) {
		requestedBySku.set(line.sku, (requestedBySku.get(line.sku) ?? 0) + line.quantity);
	}
	return [...requestedBySku].flatMap(([sku, requested]) => {
		const available = availableBySku.get(sku) ?? 0;
		return requested > available ? [{ sku, requested, available }] : [];
	});
}

// "I can order up to that amount" (US-WS-08): lowers the lines of each product, first line first, until together
// they ask for no more than is available. Lines that are left with nothing are removed.
export function lowerToAvailable(lines: CartLine[], shortfalls: Shortfall[]): CartLine[] {
	const leftBySku = new Map(shortfalls.map((s) => [s.sku, s.available]));
	return lines.flatMap((line) => {
		const left = leftBySku.get(line.sku);
		if (left === undefined) return [line];
		const quantity = Math.min(line.quantity, left);
		leftBySku.set(line.sku, left - quantity);
		return quantity > 0 ? [{ ...line, quantity }] : [];
	});
}

// Reads lines stored by an older version of the web shop, which had no id, photo or text
export function upgradeStoredLines(stored: unknown): CartLine[] {
	if (!Array.isArray(stored)) return [];
	return stored.flatMap((line) => {
		if (typeof line?.sku !== 'string' || !(line.quantity >= 1)) return [];
		return [{
			id: typeof line.id === 'string' ? line.id : newLineId(),
			sku: line.sku,
			quantity: Math.floor(line.quantity),
			photo_file: typeof line.photo_file === 'string' ? line.photo_file : null,
			text: typeof line.text === 'string' ? line.text : ''
		}];
	});
}
