import { describe, expect, it } from 'vitest';
import {
	addToCart,
	cartShortfalls,
	cartTotalCents,
	isPersonalised,
	itemCount,
	lowerToAvailable,
	removeLine,
	setPhoto,
	setQuantity,
	setText,
	upgradeStoredLines,
	type CartLine
} from './cart';
import type { Product } from './orders';

const mug: Product = { sku: 'SKU02LW', name: 'Mug', size: 'L', colour: 'White', unit_price_cents: 1295, available_quantity: 40 };
const shirt: Product = { sku: 'SKU07MB', name: 'T-shirt', size: 'M', colour: 'Black', unit_price_cents: 1995, available_quantity: 5 };
const cap: Product = { sku: 'SKU09OS', name: 'Cap', size: null, colour: 'Red', unit_price_cents: 995, available_quantity: 0 };

function line(id: string, sku: string, quantity: number, extra: Partial<CartLine> = {}): CartLine {
	return { id, sku, quantity, photo_file: null, text: '', ...extra };
}

describe('the order lines (US-WS-04)', () => {
	it('adds products, each with its own quantity, in the order they were added', () => {
		const lines = addToCart(addToCart([], 'SKU02LW', 2, 'a'), 'SKU07MB', 1, 'b');
		expect(lines).toEqual([line('a', 'SKU02LW', 2), line('b', 'SKU07MB', 1)]);
		expect(itemCount(lines)).toBe(3);
	});

	it('adds up the quantity when the same product is added again', () => {
		expect(addToCart([line('a', 'SKU02LW', 2)], 'SKU02LW', 3, 'b')).toEqual([line('a', 'SKU02LW', 5)]);
	});

	it('keeps every quantity at least 1', () => {
		expect(addToCart([], 'SKU02LW', 0, 'a')).toEqual([line('a', 'SKU02LW', 1)]);
		expect(setQuantity([line('a', 'SKU02LW', 4)], 'a', 0)).toEqual([line('a', 'SKU02LW', 1)]);
		expect(setQuantity([line('a', 'SKU02LW', 4)], 'a', NaN)).toEqual([line('a', 'SKU02LW', 1)]);
		expect(setQuantity([line('a', 'SKU02LW', 4)], 'a', 2.7)).toEqual([line('a', 'SKU02LW', 2)]);
	});

	it('removes one line', () => {
		expect(removeLine([line('a', 'SKU02LW', 2), line('b', 'SKU07MB', 1)], 'a')).toEqual([line('b', 'SKU07MB', 1)]);
	});

	it('adds up the total with the warehouse prices', () => {
		expect(cartTotalCents([line('a', 'SKU02LW', 2), line('b', 'SKU07MB', 1)], [mug, shirt])).toBe(4585);
	});
});

describe('photo and text per line (US-WS-05)', () => {
	it('stores a photo and a text on one line only', () => {
		let lines = [line('a', 'SKU02LW', 1), line('b', 'SKU07MB', 1)];
		lines = setText(setPhoto(lines, 'a', 'photo.jpg'), 'a', 'Happy birthday Mia!');
		expect(lines).toEqual([line('a', 'SKU02LW', 1, { photo_file: 'photo.jpg', text: 'Happy birthday Mia!' }), line('b', 'SKU07MB', 1)]);
	});

	it('lets the customer replace or remove the photo', () => {
		const withPhoto = setPhoto([line('a', 'SKU02LW', 1)], 'a', 'first.jpg');
		expect(setPhoto(withPhoto, 'a', 'second.jpg')[0].photo_file).toBe('second.jpg');
		expect(setPhoto(withPhoto, 'a', null)[0].photo_file).toBeNull();
	});

	it('cuts a text off at 200 characters', () => {
		expect(setText([line('a', 'SKU02LW', 1)], 'a', 'x'.repeat(250))[0].text).toHaveLength(200);
	});

	it('gives the same product a new line when the existing one is personalised, so each mug can have its own photo', () => {
		const personalised = [line('a', 'SKU02LW', 1, { photo_file: 'mia.jpg' })];
		expect(addToCart(personalised, 'SKU02LW', 1, 'b')).toEqual([...personalised, line('b', 'SKU02LW', 1)]);
	});

	it('counts a line with a photo or a non-blank text as personalised', () => {
		expect(isPersonalised(line('a', 'X', 1))).toBe(false);
		expect(isPersonalised(line('a', 'X', 1, { text: '  ' }))).toBe(false);
		expect(isPersonalised(line('a', 'X', 1, { text: 'Hi' }))).toBe(true);
		expect(isPersonalised(line('a', 'X', 1, { photo_file: 'p.jpg' }))).toBe(true);
	});

	it('reads an order stored by the previous version, which had no id, photo or text', () => {
		const upgraded = upgradeStoredLines([{ sku: 'SKU02LW', quantity: 2 }, { sku: 'bad' }, null]);
		expect(upgraded).toHaveLength(1);
		expect(upgraded[0]).toMatchObject({ sku: 'SKU02LW', quantity: 2, photo_file: null, text: '' });
		expect(typeof upgraded[0].id).toBe('string');
		expect(upgradeStoredLines('nonsense')).toEqual([]);
	});
});

describe('stock check while ordering (US-WS-08)', () => {
	it('finds the products asking for more than is available, adding up lines of the same product', () => {
		const lines = [line('a', 'SKU02LW', 2), line('b', 'SKU07MB', 3), line('c', 'SKU07MB', 4), line('d', 'SKU09OS', 1)];
		expect(cartShortfalls(lines, [mug, shirt, cap])).toEqual([
			{ sku: 'SKU07MB', requested: 7, available: 5 },
			{ sku: 'SKU09OS', requested: 1, available: 0 }
		]);
	});

	it('lowers the lines to what is available, first line first; products with none left are removed', () => {
		const lines = [line('a', 'SKU02LW', 2), line('b', 'SKU07MB', 3), line('c', 'SKU07MB', 4), line('d', 'SKU09OS', 1)];
		const shortfalls = [{ sku: 'SKU07MB', requested: 7, available: 5 }, { sku: 'SKU09OS', requested: 1, available: 0 }];
		expect(lowerToAvailable(lines, shortfalls)).toEqual([line('a', 'SKU02LW', 2), line('b', 'SKU07MB', 3), line('c', 'SKU07MB', 2)]);
	});
});
