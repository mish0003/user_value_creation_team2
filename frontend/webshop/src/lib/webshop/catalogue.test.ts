import { describe, expect, it } from 'vitest';
import { coloursFor, defaultVariant, findVariant, groupProducts, hasVariant, productImage, sizesFor, swatch } from './catalogue';
import type { Product } from './orders';

function product(sku: string, name: string, size: string | null, colour: string | null, price = 1000, stock = 10): Product {
	return { sku, name, size, colour, unit_price_cents: price, available_quantity: stock };
}

const products = [
	product('SKU01SB', 'Stuffed animal', 'S', 'Brown', 1495, 0),
	product('SKU02LW', 'Mug', 'L', 'White', 1295),
	product('SKU01MW', 'Stuffed animal', 'M', 'White', 1995),
	product('SKU03MB', 'T-shirt', 'XL', 'Black', 1800),
	product('SKU03SB', 'T-shirt', 'S', 'Black', 1800)
];

describe('groupProducts', () => {
	it('makes one group per product name, in the order the names first appear', () => {
		expect(groupProducts(products).map((g) => g.name)).toEqual(['Stuffed animal', 'Mug', 'T-shirt']);
	});

	it('lists sizes from small to large and the lowest price', () => {
		const [animal, , shirt] = groupProducts(products);
		expect(animal.sizes).toEqual(['S', 'M']);
		expect(animal.colours).toEqual(['Brown', 'White']);
		expect(animal.fromPriceCents).toBe(1495);
		expect(shirt.sizes).toEqual(['S', 'XL']);
	});

	it('leaves out empty sizes and colours', () => {
		const [group] = groupProducts([product('X', 'Card', null, null)]);
		expect(group.sizes).toEqual([]);
		expect(group.colours).toEqual([]);
	});
});

describe('variants', () => {
	const [animal] = groupProducts(products);

	it('finds the SKU for a size and colour', () => {
		expect(findVariant(animal, 'M', 'White')?.sku).toBe('SKU01MW');
		expect(findVariant(animal, 'M', 'Brown')).toBeNull();
		expect(hasVariant(animal, 'S', 'Brown')).toBe(true);
	});

	it('starts on the first variant in stock', () => {
		expect(defaultVariant(animal).sku).toBe('SKU01MW');
	});

	it('starts on the first variant when nothing is in stock', () => {
		const [group] = groupProducts([product('A', 'Mug', 'S', 'White', 1000, 0), product('B', 'Mug', 'L', 'White', 1000, 0)]);
		expect(defaultVariant(group).sku).toBe('A');
	});
});

describe('swatch', () => {
	it('knows common colour names and falls back to grey', () => {
		expect(swatch('White')).toBe('#ffffff');
		expect(swatch('Turquoise')).toBe('#c9ccca');
	});
});

describe('productImage', () => {
	it('prefers the warehouse image, then the shop photo, then none', () => {
		expect(productImage({ name: 'Mug', image_url: 'https://cdn/x.jpg' })).toBe('https://cdn/x.jpg');
		expect(productImage({ name: 'Mug' })).toBe('/products/mug.webp');
		expect(productImage({ name: 'Stuffed animal', image_url: null })).toBe('/products/stuffed-animal.webp');
		expect(productImage({ name: 'Keyring' })).toBeNull();
		expect(productImage(undefined)).toBeNull();
	});
});

describe('sizesFor and coloursFor', () => {
	const [animal] = groupProducts(products);

	it('lists only the combinations the warehouse has', () => {
		expect(sizesFor(animal, 'White')).toEqual(['M']);
		expect(sizesFor(animal, 'Brown')).toEqual(['S']);
		expect(coloursFor(animal, 'S')).toEqual(['Brown']);
		expect(coloursFor(animal, 'M')).toEqual(['White']);
	});
});
