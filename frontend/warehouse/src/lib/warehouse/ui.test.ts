import { describe, it, expect } from 'vitest';
import { changedStockCells, loadOperatorName, matchesStockSearch, saveOperatorName } from './ui.js';
import type { StockRow } from './stock.js';

const row: StockRow = {
	sku: 'SKU02LW', name: 'Mug', size: 'L', colour: 'White', unit_price_cents: 1295,
	quantity_on_hand: 40, quantity_reserved: 2, available_quantity: 38, quantity_in_transit: 300,
	quantity_hong_kong: 200, quantity_owned: 540, reorder_point: 20, reorder_quantity: 200, below_reorder_point: false,
	on_product_list: true, low_stock_alert_open: false, updated_at: '2026-12-13T10:00:00.000Z'
};

function memoryStorage() {
	const values = new Map<string, string>();
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => { values.set(key, value); }
	};
}

describe('operator name', () => {
	it('is remembered in the browser', () => {
		const storage = memoryStorage();
		saveOperatorName('Jan de Vries', storage);
		expect(loadOperatorName(storage)).toBe('Jan de Vries');
	});

	it('is empty the first time, or when the storage is blocked', () => {
		const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
		expect(loadOperatorName(memoryStorage())).toBe('');
		expect(loadOperatorName(null)).toBe('');
		expect(loadOperatorName(blocked)).toBe('');
		expect(() => saveOperatorName('Jan', blocked)).not.toThrow();
	});
});

describe('changedStockCells', () => {
	it('names only the numbers that changed', () => {
		const after = { ...row, quantity_reserved: 4, available_quantity: 36 };
		expect(changedStockCells([row], [after])).toEqual(['SKU02LW:quantity_reserved', 'SKU02LW:available_quantity']);
	});

	it('finds nothing when nothing changed, or for a new SKU', () => {
		expect(changedStockCells([row], [{ ...row }])).toEqual([]);
		expect(changedStockCells([], [row])).toEqual([]);
	});
});

describe('matchesStockSearch', () => {
	it('finds a product by part of its SKU or name, ignoring capitals', () => {
		expect(matchesStockSearch(row, '02lw')).toBe(true);
		expect(matchesStockSearch(row, 'MU')).toBe(true);
	});

	it('needs every typed word, also size and colour', () => {
		expect(matchesStockSearch(row, 'mug white')).toBe(true);
		expect(matchesStockSearch(row, 'mug pink')).toBe(false);
	});

	it('matches every row when the search is empty', () => {
		expect(matchesStockSearch(row, '')).toBe(true);
		expect(matchesStockSearch(row, '   ')).toBe(true);
	});

	it('finds nothing for text that is not in the product', () => {
		expect(matchesStockSearch(row, 't-shirt')).toBe(false);
	});
});
