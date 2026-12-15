import type { PurchaseOrder } from './purchaseOrders.js';
import type { ExtraProduction } from './production.js';

// The catalog of the Hong Kong supplier: the blank products it makes for Gifts-4-U, with the stock per SKU.
// The SKUs are the ones in the warehouse seed; the SKU code is SKU + 2-digit product + size letter + colour letter,
// e.g. SKU02LW = mug, large, white. The photos are the same ones the web shop shows (frontend/webshop/static/products).
// New products and sizes added on the page ("New product", catalog.ts) are merged in after these.

// DEMO STOCK: the Hong Kong service keeps no stock yet, so "produced" is a fixed demo number per SKU.
// The numbers are chosen so the seed shows both cases: PO-2026-000045 can ship in full,
// PO-2026-000046 asks for 150 T-shirts while only 90 are available, so it needs "Dispatch fewer…" (US-HK-11).
export type BlankVariant = {
	sku: string;
	size: string;
	colour: string;
	produced: number;
	// Added on the page with "New product", so it can be removed again
	custom?: boolean;
	// Its own photo, when one was uploaded for it; otherwise the product's photo is shown
	image?: string | null;
};

export type Blank = {
	// The first 5 characters of the SKU, e.g. SKU02 for every mug
	family: string;
	name: string;
	// null for a new product without a photo: the page shows a placeholder
	image: string | null;
	variants: BlankVariant[];
};

export const BLANKS: Blank[] = [
	{
		family: 'SKU02',
		name: 'Mug',
		image: '/blanks/mug.webp',
		variants: [{ sku: 'SKU02LW', size: 'Large', colour: 'White', produced: 800 }]
	},
	{
		family: 'SKU03',
		name: 'T-shirt',
		image: '/blanks/t-shirt.webp',
		variants: [{ sku: 'SKU03MP', size: 'Medium', colour: 'Pink', produced: 90 }]
	},
	{
		family: 'SKU01',
		name: 'Stuffed animal',
		image: '/blanks/stuffed-animal.webp',
		variants: [
			{ sku: 'SKU01SB', size: 'Small', colour: 'Brown', produced: 180 },
			{ sku: 'SKU01MW', size: 'Medium', colour: 'White', produced: 250 }
		]
	}
];

// The sizes and colours a SKU can have, with their letter in the SKU code. Every letter is used once,
// so Black is K (B is Brown in the warehouse seed) and Blue is U.
export const SIZES = [
	{ name: 'Small', code: 'S' },
	{ name: 'Medium', code: 'M' },
	{ name: 'Large', code: 'L' },
	{ name: 'Extra large', code: 'X' },
	// F = "free size", as Hong Kong suppliers write one size (an O would look like a zero in the SKU)
	{ name: 'One size', code: 'F' }
] as const;

export const COLOURS = [
	{ name: 'White', code: 'W', swatch: '#ffffff' },
	{ name: 'Black', code: 'K', swatch: '#1f1f1f' },
	{ name: 'Brown', code: 'B', swatch: '#8a5a33' },
	{ name: 'Pink', code: 'P', swatch: '#f2a7c3' },
	{ name: 'Red', code: 'R', swatch: '#c8102e' },
	{ name: 'Blue', code: 'U', swatch: '#2f5fb3' },
	{ name: 'Green', code: 'G', swatch: '#2f8a4c' },
	{ name: 'Yellow', code: 'Y', swatch: '#f2c230' },
	{ name: 'Silver', code: 'S', swatch: '#b8bcc2' }
] as const;

// Every SKU with its product, in catalog order: one card per SKU on the page, one option in "Produce more"
export function skuItems(catalog: Blank[] = BLANKS) {
	return catalog.flatMap((blank) => blank.variants.map((variant) => ({ blank, variant })));
}

export type SkuItem = ReturnType<typeof skuItems>[number];

// The colour dot next to a SKU; null for a colour without one
export function swatchFor(colour: string): string | null {
	return COLOURS.find((candidate) => candidate.name === colour)?.swatch ?? null;
}

// The blank a SKU belongs to, e.g. SKU02LW -> Mug; null for a SKU the catalog does not know (no photo then)
export function blankForSku(sku: string, catalog: Blank[] = BLANKS): Blank | null {
	return catalog.find((blank) => sku.startsWith(blank.family)) ?? null;
}

export type SkuStock = {
	produced: number;
	// Units in purchase orders that are dispatched. The list has no shipped quantities, so after
	// "Dispatch fewer…" this counts the ordered quantity: the available stock is then a little too low, never too high.
	shipped: number;
	available: number;
	// Units in purchase orders that are still to dispatch
	onOpenOrders: number;
};

const STILL_TO_DISPATCH = new Set(['received', 'partially_dispatched']);

// The stock of every SKU in the catalog: available = produced − shipped, never below 0.
// Produced = the demo number above + what was made with "Produce more" (production.ts).
export function stockBySku(
	purchaseOrders: PurchaseOrder[],
	extraProduction: ExtraProduction = {},
	catalog: Blank[] = BLANKS
): Map<string, SkuStock> {
	const stock = new Map<string, SkuStock>();
	for (const { variant } of skuItems(catalog)) {
		const produced = variant.produced + (extraProduction[variant.sku] ?? 0);
		stock.set(variant.sku, { produced, shipped: 0, available: produced, onOpenOrders: 0 });
	}
	for (const purchaseOrder of purchaseOrders) {
		for (const line of purchaseOrder.lines) {
			const sku = stock.get(line.sku);
			if (!sku) continue;
			if (purchaseOrder.status === 'dispatched') sku.shipped += line.quantity;
			else if (STILL_TO_DISPATCH.has(purchaseOrder.status)) sku.onOpenOrders += line.quantity;
		}
	}
	for (const sku of stock.values()) sku.available = Math.max(0, sku.produced - sku.shipped);
	return stock;
}

// How many units of an order line cannot ship now; 0 when there is enough, or for a SKU without stock numbers
export function shortfall(stock: Map<string, SkuStock>, sku: string, quantity: number): number {
	const skuStock = stock.get(sku);
	return skuStock ? Math.max(0, quantity - skuStock.available) : 0;
}
