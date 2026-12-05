import type { Product } from './orders';

// One line in the customer's order before it is placed (US-WS-04): a product and its quantity
export type CartLine = {
	sku: string;
	quantity: number;
};

// A product that cannot be delivered in the requested amount
export type Shortfall = {
	sku: string;
	requested: number;
	available: number;
};

// Adds a product to the order. When the product is already in it, the quantities are added up.
export function addToCart(lines: CartLine[], sku: string, quantity: number): CartLine[] {
	const amount = Math.max(1, Math.floor(quantity));
	const existing = lines.find((line) => line.sku === sku);
	if (existing) {
		return lines.map((line) => (line.sku === sku ? { ...line, quantity: line.quantity + amount } : line));
	}
	return [...lines, { sku, quantity: amount }];
}

// Changes the quantity of one line; a quantity below 1 becomes 1 (removing is a separate button)
export function setQuantity(lines: CartLine[], sku: string, quantity: number): CartLine[] {
	const amount = Number.isFinite(quantity) ? Math.max(1, Math.floor(quantity)) : 1;
	return lines.map((line) => (line.sku === sku ? { ...line, quantity: amount } : line));
}

export function removeLine(lines: CartLine[], sku: string): CartLine[] {
	return lines.filter((line) => line.sku !== sku);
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

// US-WS-08: the lines asking for more than the warehouse has. Shown on the order page before the customer
// can continue; the web shop checks the stock again when the customer reviews the order.
export function cartShortfalls(lines: CartLine[], products: Product[]): Shortfall[] {
	const availableBySku = new Map(products.map((p) => [p.sku, p.available_quantity]));
	return lines.flatMap((line) => {
		const available = availableBySku.get(line.sku) ?? 0;
		return line.quantity > available ? [{ sku: line.sku, requested: line.quantity, available }] : [];
	});
}

// "I can order up to that amount" (US-WS-08): lowers every line to what is available.
// Lines with nothing available are removed.
export function lowerToAvailable(lines: CartLine[], shortfalls: Shortfall[]): CartLine[] {
	const availableBySku = new Map(shortfalls.map((s) => [s.sku, s.available]));
	return lines.flatMap((line) => {
		const available = availableBySku.get(line.sku);
		if (available === undefined) return [line];
		return available > 0 ? [{ ...line, quantity: Math.min(line.quantity, available) }] : [];
	});
}
