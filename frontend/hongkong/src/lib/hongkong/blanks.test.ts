import { describe, expect, it } from 'vitest';
import { blankForSku } from './blanks.js';

describe('blankForSku', () => {
	it('finds the blank of every seeded SKU by its product number', () => {
		expect(blankForSku('SKU02LW')?.name).toBe('Mug');
		expect(blankForSku('SKU03MP')?.name).toBe('T-shirt');
		expect(blankForSku('SKU01SB')?.name).toBe('Stuffed animal');
		expect(blankForSku('SKU01MW')?.image).toBe('/blanks/stuffed-animal.webp');
	});

	it('returns null for a SKU it does not know', () => {
		expect(blankForSku('SKU09XX')).toBeNull();
	});
});
