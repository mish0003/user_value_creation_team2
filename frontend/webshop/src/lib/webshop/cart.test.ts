import { describe, expect, it } from 'vitest';
import { addToCart, cartShortfalls, cartTotalCents, itemCount, lowerToAvailable, removeLine, setQuantity } from './cart';
import type { Product } from './orders';

const mug: Product = { sku: 'SKU02LW', name: 'Mug', size: 'L', colour: 'White', unit_price_cents: 1295, available_quantity: 40 };
const shirt: Product = { sku: 'SKU07MB', name: 'T-shirt', size: 'M', colour: 'Black', unit_price_cents: 1995, available_quantity: 5 };
const cap: Product = { sku: 'SKU09OS', name: 'Cap', size: null, colour: 'Red', unit_price_cents: 995, available_quantity: 0 };

describe('the order lines (US-WS-04)', () => {
	it('adds products, each with its own quantity, in the order they were added', () => {
		const lines = addToCart(addToCart([], 'SKU02LW', 2), 'SKU07MB', 1);
		expect(lines).toEqual([{ sku: 'SKU02LW', quantity: 2 }, { sku: 'SKU07MB', quantity: 1 }]);
		expect(itemCount(lines)).toBe(3);
	});

	it('adds up the quantity when the same product is added again', () => {
		expect(addToCart([{ sku: 'SKU02LW', quantity: 2 }], 'SKU02LW', 3)).toEqual([{ sku: 'SKU02LW', quantity: 5 }]);
	});

	it('keeps every quantity at least 1', () => {
		expect(addToCart([], 'SKU02LW', 0)).toEqual([{ sku: 'SKU02LW', quantity: 1 }]);
		expect(setQuantity([{ sku: 'SKU02LW', quantity: 4 }], 'SKU02LW', 0)).toEqual([{ sku: 'SKU02LW', quantity: 1 }]);
		expect(setQuantity([{ sku: 'SKU02LW', quantity: 4 }], 'SKU02LW', NaN)).toEqual([{ sku: 'SKU02LW', quantity: 1 }]);
		expect(setQuantity([{ sku: 'SKU02LW', quantity: 4 }], 'SKU02LW', 2.7)).toEqual([{ sku: 'SKU02LW', quantity: 2 }]);
	});

	it('removes a line', () => {
		expect(removeLine([{ sku: 'SKU02LW', quantity: 2 }, { sku: 'SKU07MB', quantity: 1 }], 'SKU02LW')).toEqual([{ sku: 'SKU07MB', quantity: 1 }]);
	});

	it('adds up the total with the warehouse prices', () => {
		expect(cartTotalCents([{ sku: 'SKU02LW', quantity: 2 }, { sku: 'SKU07MB', quantity: 1 }], [mug, shirt])).toBe(4585);
	});
});

describe('stock check while ordering (US-WS-08)', () => {
	it('finds the lines asking for more than is available', () => {
		const lines = [{ sku: 'SKU02LW', quantity: 2 }, { sku: 'SKU07MB', quantity: 8 }, { sku: 'SKU09OS', quantity: 1 }];
		expect(cartShortfalls(lines, [mug, shirt, cap])).toEqual([
			{ sku: 'SKU07MB', requested: 8, available: 5 },
			{ sku: 'SKU09OS', requested: 1, available: 0 }
		]);
	});

	it('lets the customer order up to the available amount; products with none left are removed', () => {
		const lines = [{ sku: 'SKU02LW', quantity: 2 }, { sku: 'SKU07MB', quantity: 8 }, { sku: 'SKU09OS', quantity: 1 }];
		const shortfalls = [{ sku: 'SKU07MB', requested: 8, available: 5 }, { sku: 'SKU09OS', requested: 1, available: 0 }];
		expect(lowerToAvailable(lines, shortfalls)).toEqual([{ sku: 'SKU02LW', quantity: 2 }, { sku: 'SKU07MB', quantity: 5 }]);
	});
});
