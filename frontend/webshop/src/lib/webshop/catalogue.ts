import type { Product } from './orders';

// The products page shows one card per product (e.g. "Mug") with its sizes and colours as choices.
// Each size + colour combination is its own SKU in the warehouse.
export type ProductGroup = {
	name: string;
	variants: Product[];
	sizes: string[];
	colours: string[];
	fromPriceCents: number;
};

// Sizes in the order customers expect, not alphabetical
const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

function sizeRank(size: string): number {
	const rank = SIZE_ORDER.indexOf(size.toUpperCase());
	return rank === -1 ? SIZE_ORDER.length : rank;
}

function unique(values: (string | null)[]): string[] {
	return [...new Set(values.filter((value): value is string => value !== null && value !== ''))];
}

// Groups the warehouse products by name, keeping the order in which the names first appear
export function groupProducts(products: Product[]): ProductGroup[] {
	const groups = new Map<string, Product[]>();
	for (const product of products) {
		groups.set(product.name, [...(groups.get(product.name) ?? []), product]);
	}
	return [...groups].map(([name, variants]) => ({
		name,
		variants,
		sizes: unique(variants.map((v) => v.size)).sort((a, b) => sizeRank(a) - sizeRank(b)),
		colours: unique(variants.map((v) => v.colour)),
		fromPriceCents: Math.min(...variants.map((v) => v.unit_price_cents))
	}));
}

// The variant for a chosen size and colour. null when that combination does not exist.
export function findVariant(group: ProductGroup, size: string | null, colour: string | null): Product | null {
	return group.variants.find((v) => (v.size ?? null) === size && (v.colour ?? null) === colour) ?? null;
}

// The variant a card starts on: the first one in stock, otherwise the first one
export function defaultVariant(group: ProductGroup): Product {
	return group.variants.find((v) => v.available_quantity > 0) ?? group.variants[0];
}

// The sizes a colour comes in, and the colours a size comes in, in the card's order
export function sizesFor(group: ProductGroup, colour: string | null): string[] {
	return group.sizes.filter((size) => hasVariant(group, size, colour));
}

export function coloursFor(group: ProductGroup, size: string | null): string[] {
	return group.colours.filter((colour) => hasVariant(group, size, colour));
}

// Whether a size or colour can still be picked together with the other choice
export function hasVariant(group: ProductGroup, size: string | null, colour: string | null): boolean {
	return findVariant(group, size, colour) !== null;
}

// Swatch colours for the colour names the warehouse uses; unknown names get a neutral grey
const SWATCHES: Record<string, string> = {
	white: '#ffffff',
	black: '#1c1f1d',
	brown: '#8a5a3c',
	grey: '#9aa09c',
	gray: '#9aa09c',
	red: '#c0392b',
	blue: '#2f5d8a',
	green: '#3f7d4e',
	yellow: '#e5b93a',
	pink: '#e7a1b0',
	beige: '#e3d4b8',
	navy: '#1f2f4d'
};

export function swatch(colour: string): string {
	return SWATCHES[colour.toLowerCase()] ?? '#c9ccca';
}

// Product photos kept in the web shop (static/products) until the warehouse sends an image_url per SKU.
// One photo per product for now; colours get their own photo once the warehouse has them.
const PRODUCT_PHOTOS: Record<string, string> = {
	mug: '/products/mug.webp',
	'stuffed animal': '/products/stuffed-animal.webp',
	't-shirt': '/products/t-shirt.webp'
};

// The photo to show for a product: the warehouse's image_url first, then the web shop's own photo
export function productImage(product: { name: string; image_url?: string | null } | undefined): string | null {
	if (!product) return null;
	return product.image_url ?? PRODUCT_PHOTOS[product.name.toLowerCase()] ?? null;
}
