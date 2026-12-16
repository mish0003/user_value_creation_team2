// The blank products the Hong Kong supplier makes for Gifts-4-U, so the purchase order list can show a photo and
// the product name next to every SKU. The SKU code is SKU + 2-digit product + size letter + colour letter
// (warehouse seed), e.g. SKU02LW = mug, large, white. The photos are the same ones the web shop shows
// (frontend/webshop/static/products).

export type Blank = {
	// The first 5 characters of the SKU, e.g. SKU02 for every mug
	family: string;
	name: string;
	image: string;
};

export const BLANKS: Blank[] = [
	{ family: 'SKU02', name: 'Mug', image: '/blanks/mug.webp' },
	{ family: 'SKU03', name: 'T-shirt', image: '/blanks/t-shirt.webp' },
	{ family: 'SKU01', name: 'Stuffed animal', image: '/blanks/stuffed-animal.webp' }
];

// The blank a SKU belongs to, e.g. SKU02LW -> Mug; null for a SKU we do not know (no photo then)
export function blankForSku(sku: string): Blank | null {
	return BLANKS.find((blank) => sku.startsWith(blank.family)) ?? null;
}
