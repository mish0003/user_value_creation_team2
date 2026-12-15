import { describe, expect, it } from 'vitest';
import { BLANKS, blankForSku, skuItems, stockBySku } from './blanks.js';
import { photoSrc } from './photos.js';
import {
	EMPTY_CATALOG,
	addBlank,
	buildSku,
	loadCustomCatalog,
	mergeCatalog,
	newBlankError,
	nextFamily,
	removeBlank,
	saveCustomCatalog,
	skuFor,
	type NewBlankInput
} from './catalog.js';

function memoryStorage(initial: Record<string, string> = {}) {
	const values = new Map(Object.entries(initial));
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => {
			values.set(key, value);
		}
	};
}

const keyChain: NewBlankInput = { kind: 'product', name: 'Key chain', size: 'One size', colour: 'Silver', produced: 100, photo: null };
const largeWhiteTShirt: NewBlankInput = { kind: 'variant', family: 'SKU03', size: 'Large', colour: 'White', produced: 50, photo: null };
const PHOTO = '3f2b6c1e-8a4d-4c7e-9b1a-2d3e4f5a6b7c.png';

describe('SKU codes', () => {
	it('are SKU + product number + size letter + colour letter, like the warehouse', () => {
		expect(buildSku('SKU02', 'Large', 'White')).toBe('SKU02LW');
		expect(buildSku('SKU01', 'Small', 'Brown')).toBe('SKU01SB');
		expect(buildSku('SKU04', 'One size', 'Silver')).toBe('SKU04FS');
		expect(buildSku('SKU04', 'Huge', 'White')).toBeNull();
	});

	it('give a new product the next product number', () => {
		expect(nextFamily(BLANKS)).toBe('SKU04');
		expect(skuFor(BLANKS, keyChain)).toBe('SKU04FS');
		expect(skuFor(BLANKS, largeWhiteTShirt)).toBe('SKU03LW');
	});
});

describe('adding a new blank', () => {
	it('adds a new size of an existing product under that product', () => {
		const { custom, sku } = addBlank(EMPTY_CATALOG, BLANKS, largeWhiteTShirt);
		const catalog = mergeCatalog(BLANKS, custom);
		expect(sku).toBe('SKU03LW');
		expect(blankForSku('SKU03LW', catalog)?.variants.map((variant) => variant.sku)).toEqual(['SKU03MP', 'SKU03LW']);
		expect(stockBySku([], {}, catalog).get('SKU03LW')).toEqual({ produced: 50, shipped: 0, available: 50, onOpenOrders: 0 });
	});

	it('adds a new product at the end of the catalog, without a photo', () => {
		const { custom } = addBlank(EMPTY_CATALOG, BLANKS, keyChain);
		const catalog = mergeCatalog(BLANKS, custom);
		expect(catalog.at(-1)).toEqual({
			family: 'SKU04',
			name: 'Key chain',
			image: null,
			variants: [{ sku: 'SKU04FS', size: 'One size', colour: 'Silver', produced: 100, custom: true }]
		});
		expect(nextFamily(catalog)).toBe('SKU05');
	});

	it('shows an uploaded photo: on a new product, or on a new size instead of the product photo', () => {
		let { custom } = addBlank(EMPTY_CATALOG, BLANKS, { ...keyChain, photo: PHOTO });
		custom = addBlank(custom, mergeCatalog(BLANKS, custom), { ...largeWhiteTShirt, photo: PHOTO }).custom;
		const catalog = mergeCatalog(BLANKS, custom);
		expect(blankForSku('SKU04FS', catalog)?.image).toBe(photoSrc(PHOTO));
		const tShirt = blankForSku('SKU03LW', catalog);
		expect(tShirt?.image).toBe('/blanks/t-shirt.webp');
		expect(tShirt?.variants.find((variant) => variant.sku === 'SKU03LW')?.image).toBe(photoSrc(PHOTO));
	});

	it('refuses a SKU that is already in the catalog', () => {
		const pinkTShirt: NewBlankInput = { ...largeWhiteTShirt, size: 'Medium', colour: 'Pink' };
		expect(newBlankError(BLANKS, pinkTShirt)).toBe('SKU03MP is already in the catalog.');
		const catalog = mergeCatalog(BLANKS, addBlank(EMPTY_CATALOG, BLANKS, largeWhiteTShirt).custom);
		expect(newBlankError(catalog, largeWhiteTShirt)).toBe('SKU03LW is already in the catalog.');
	});

	it('needs a new name of 2 to 40 characters for a new product', () => {
		expect(newBlankError(BLANKS, keyChain)).toBeNull();
		expect(newBlankError(BLANKS, { ...keyChain, name: ' ' })).toMatch(/name of 2 to 40/);
		expect(newBlankError(BLANKS, { ...keyChain, name: 'x'.repeat(41) })).toMatch(/name of 2 to 40/);
		expect(newBlankError(BLANKS, { ...keyChain, name: 'mug' })).toBe('Mug is already in the catalog. Add a size or colour to it instead.');
	});

	it('needs a known product, size, colour and a whole number of units from 0', () => {
		expect(newBlankError(BLANKS, { ...largeWhiteTShirt, family: 'SKU09' })).toBe('Choose the product.');
		expect(newBlankError(BLANKS, { ...largeWhiteTShirt, size: '' })).toBe('Choose a size and a colour.');
		expect(newBlankError(BLANKS, { ...largeWhiteTShirt, produced: 0 })).toBeNull();
		for (const produced of [null, -1, 2.5, 10001]) {
			expect(newBlankError(BLANKS, { ...largeWhiteTShirt, produced })).toMatch(/whole number of units/);
		}
	});

	it('can be removed again; a new product goes when its last SKU goes', () => {
		let { custom } = addBlank(EMPTY_CATALOG, BLANKS, keyChain);
		custom = addBlank(custom, mergeCatalog(BLANKS, custom), largeWhiteTShirt).custom;
		custom = removeBlank(custom, 'SKU04FS');
		expect(custom).toEqual({ products: [], variants: [expect.objectContaining({ sku: 'SKU03LW' })] });
		expect(skuItems(mergeCatalog(BLANKS, custom))).toHaveLength(5);
	});
});

describe('remembering the additions', () => {
	it('are saved in the browser and loaded again', () => {
		const storage = memoryStorage();
		const { custom } = addBlank(EMPTY_CATALOG, BLANKS, keyChain);
		saveCustomCatalog(custom, storage);
		expect(loadCustomCatalog(storage)).toEqual(custom);
	});

	it('are empty the first time or after a broken value, and leave out broken entries', () => {
		expect(loadCustomCatalog(memoryStorage())).toEqual(EMPTY_CATALOG);
		expect(loadCustomCatalog(null)).toEqual(EMPTY_CATALOG);
		expect(loadCustomCatalog(memoryStorage({ 'hongkong.customCatalog': 'not json' }))).toEqual(EMPTY_CATALOG);
		const broken = JSON.stringify({
			products: [{ family: 'SKU04', name: 'Key chain', photo: '../../etc/passwd' }, { family: 'nope', name: 'x' }],
			variants: [
				{ family: 'SKU04', sku: 'SKU04FS', size: 'One size', colour: 'Silver', produced: 5 },
				{ family: 'SKU04', sku: 'SKU04ZZ', size: 'One size', colour: 'Silver', produced: 5 },
				{ family: 'SKU03', sku: 'SKU03LW', size: 'Large', colour: 'White', produced: -1 }
			]
		});
		expect(loadCustomCatalog(memoryStorage({ 'hongkong.customCatalog': broken }))).toEqual({
			products: [{ family: 'SKU04', name: 'Key chain', photo: null }],
			variants: [{ family: 'SKU04', sku: 'SKU04FS', size: 'One size', colour: 'Silver', produced: 5, photo: null }]
		});
	});

	it('never shows a SKU twice, even if the saved additions repeat one', () => {
		const repeated = {
			products: [],
			variants: [{ family: 'SKU03', sku: 'SKU03MP', size: 'Medium', colour: 'Pink', produced: 5, photo: null }]
		};
		expect(skuItems(mergeCatalog(BLANKS, repeated))).toHaveLength(4);
	});
});
