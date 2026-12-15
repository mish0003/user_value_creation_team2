import { COLOURS, SIZES, skuItems, type Blank } from './blanks.js';
import { MAX_PRODUCTION_UNITS } from './production.js';
import { isPhotoFileName, photoSrc } from './photos.js';

// "New product" on the catalog: the supplier adds a size or colour to a product it already makes
// (e.g. a large white T-shirt, SKU03LW) or a whole new product (e.g. a key chain, SKU04FS).
// DEMO DATA, like the stock: the Hong Kong service has no catalog table, so the additions are remembered in this
// browser (localStorage) and merged into the catalog of blanks.ts. The warehouse and the web shop do not know them.
// A photo can be uploaded with it: the file is saved by the Hong Kong service (photos.ts), the name is kept here.

// photo: the file name the Hong Kong service gave the uploaded photo, or null without a photo
export type CustomProduct = { family: string; name: string; photo: string | null };
export type CustomVariant = { family: string; sku: string; size: string; colour: string; produced: number; photo: string | null };
export type CustomCatalog = { products: CustomProduct[]; variants: CustomVariant[] };

export const EMPTY_CATALOG: CustomCatalog = { products: [], variants: [] };

export type NewBlankInput =
	| { kind: 'variant'; family: string; size: string; colour: string; produced: number | null; photo: string | null }
	| { kind: 'product'; name: string; size: string; colour: string; produced: number | null; photo: string | null };

const STORAGE_KEY = 'hongkong.customCatalog';
const MAX_NAME_LENGTH = 40;

// The catalog of blanks.ts with the additions: new sizes under their product, new products at the end
export function mergeCatalog(base: Blank[], custom: CustomCatalog): Blank[] {
	const products: Blank[] = [
		...base.map((blank) => ({ ...blank, variants: [...blank.variants] })),
		...custom.products
			.filter((product) => !base.some((blank) => blank.family === product.family))
			.map(
				(product): Blank => ({
					family: product.family,
					name: product.name,
					image: product.photo ? photoSrc(product.photo) : null,
					variants: []
				})
			)
	];
	const skus = new Set(skuItems(base).map(({ variant }) => variant.sku));
	for (const variant of custom.variants) {
		const product = products.find((blank) => blank.family === variant.family);
		// A SKU is on the page once, even if the saved additions somehow repeat one
		if (!product || skus.has(variant.sku)) continue;
		skus.add(variant.sku);
		product.variants.push({
			sku: variant.sku,
			size: variant.size,
			colour: variant.colour,
			produced: variant.produced,
			custom: true,
			...(variant.photo && { image: photoSrc(variant.photo) })
		});
	}
	return products.filter((blank) => blank.variants.length > 0);
}

// SKU + product number + size letter + colour letter, e.g. SKU04 + One size + Silver = SKU04FS; null for an unknown size or colour
export function buildSku(family: string, size: string, colour: string): string | null {
	const sizeCode = SIZES.find((candidate) => candidate.name === size)?.code;
	const colourCode = COLOURS.find((candidate) => candidate.name === colour)?.code;
	return sizeCode && colourCode ? `${family}${sizeCode}${colourCode}` : null;
}

// The product number a new product gets: one higher than the highest in the catalog, e.g. SKU04 after SKU03
export function nextFamily(catalog: Blank[]): string | null {
	const highest = Math.max(0, ...catalog.map((blank) => Number(blank.family.slice(3))));
	return highest >= 99 ? null : `SKU${String(highest + 1).padStart(2, '0')}`;
}

// The SKU the form would create, or null while it cannot be made yet
export function skuFor(catalog: Blank[], input: NewBlankInput): string | null {
	const family = input.kind === 'variant' ? input.family : nextFamily(catalog);
	return family ? buildSku(family, input.size, input.colour) : null;
}

// What is wrong with the form, or null when the new blank can be added
export function newBlankError(catalog: Blank[], input: NewBlankInput): string | null {
	if (input.kind === 'product') {
		const name = input.name.trim();
		if (name.length < 2 || name.length > MAX_NAME_LENGTH) return `Give the product a name of 2 to ${MAX_NAME_LENGTH} characters.`;
		const existing = catalog.find((blank) => blank.name.toLowerCase() === name.toLowerCase());
		if (existing) return `${existing.name} is already in the catalog. Add a size or colour to it instead.`;
		if (!nextFamily(catalog)) return 'The catalog is full: product numbers go up to 99.';
	} else if (!catalog.some((blank) => blank.family === input.family)) {
		return 'Choose the product.';
	}
	const sku = skuFor(catalog, input);
	if (!sku) return 'Choose a size and a colour.';
	if (skuItems(catalog).some(({ variant }) => variant.sku === sku)) return `${sku} is already in the catalog.`;
	const produced = input.produced;
	if (produced === null || !Number.isInteger(produced) || produced < 0 || produced > MAX_PRODUCTION_UNITS) {
		return `Enter a whole number of units from 0 to ${MAX_PRODUCTION_UNITS}.`;
	}
	return null;
}

// The additions after adding the new blank; the caller checks newBlankError first
export function addBlank(custom: CustomCatalog, catalog: Blank[], input: NewBlankInput): { custom: CustomCatalog; sku: string } {
	const sku = skuFor(catalog, input) as string;
	const family = sku.slice(0, 5);
	// A new product keeps the photo; a new size of an existing product gets its own photo
	const products =
		input.kind === 'product' ? [...custom.products, { family, name: input.name.trim(), photo: input.photo }] : custom.products;
	const variant: CustomVariant = {
		family,
		sku,
		size: input.size,
		colour: input.colour,
		produced: input.produced ?? 0,
		photo: input.kind === 'variant' ? input.photo : null
	};
	return { custom: { products, variants: [...custom.variants, variant] }, sku };
}

// The additions without one added SKU; its product goes too when it has no sizes left
export function removeBlank(custom: CustomCatalog, sku: string): CustomCatalog {
	const variants = custom.variants.filter((variant) => variant.sku !== sku);
	const products = custom.products.filter((product) => variants.some((variant) => variant.family === product.family));
	return { products, variants };
}

type CatalogStorage = Pick<Storage, 'getItem' | 'setItem'>;

function browserStorage(): CatalogStorage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

function isText(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}

// The saved additions; anything broken is left out, so it cannot break the catalog
export function loadCustomCatalog(storage: CatalogStorage | null = browserStorage()): CustomCatalog {
	try {
		const saved = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null');
		if (!saved || !Array.isArray(saved.products) || !Array.isArray(saved.variants)) return EMPTY_CATALOG;
		const products: CustomProduct[] = saved.products
			.filter((product: CustomProduct) => /^SKU\d{2}$/.test(product?.family) && isText(product?.name))
			.map((product: CustomProduct) => ({
				family: product.family,
				name: product.name,
				photo: isPhotoFileName(product.photo) ? product.photo : null
			}));
		const variants: CustomVariant[] = saved.variants
			.filter(
				(variant: CustomVariant) =>
					isText(variant?.sku) &&
					buildSku(variant.family, variant.size, variant.colour) === variant.sku &&
					Number.isInteger(variant.produced) &&
					variant.produced >= 0
			)
			.map((variant: CustomVariant) => ({ ...variant, photo: isPhotoFileName(variant.photo) ? variant.photo : null }));
		return { products, variants };
	} catch {
		return EMPTY_CATALOG;
	}
}

export function saveCustomCatalog(custom: CustomCatalog, storage: CatalogStorage | null = browserStorage()): void {
	try {
		storage?.setItem(STORAGE_KEY, JSON.stringify(custom));
	} catch {
		// Not remembered; the page still shows it until it is reloaded
	}
}
