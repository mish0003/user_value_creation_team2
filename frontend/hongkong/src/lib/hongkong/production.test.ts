import { describe, expect, it } from 'vitest';
import { shortfall, stockBySku } from './blanks.js';
import { addProduction, loadProduction, productionUnitsError, saveProduction } from './production.js';
import type { PurchaseOrder } from './purchaseOrders.js';

function memoryStorage(initial: Record<string, string> = {}) {
	const values = new Map(Object.entries(initial));
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => {
			values.set(key, value);
		}
	};
}

const blocked = {
	getItem: (): string | null => {
		throw new Error('blocked');
	},
	setItem: () => {
		throw new Error('blocked');
	}
};

// PO-2026-000046 of the seed: 150 T-shirts, while 90 are produced
const tShirtOrder: PurchaseOrder = {
	po_number: 'PO-2026-000046',
	status: 'received',
	planned_dispatch_date: '2026-12-19',
	eta: null,
	dispatch_notice_sent: null,
	lines: [{ line_number: 1, sku: 'SKU03MP', quantity: 150 }],
	received_at: '2026-11-28T02:00:00.000Z',
	updated_at: '2026-11-28T02:00:00.000Z'
};

describe('produce more', () => {
	it('adds the units to what was produced before', () => {
		const once = addProduction({}, 'SKU03MP', 60);
		expect(once).toEqual({ SKU03MP: 60 });
		expect(addProduction(once, 'SKU03MP', 40)).toEqual({ SKU03MP: 100 });
		expect(once).toEqual({ SKU03MP: 60 });
	});

	it('closes the shortage, so the T-shirt order can ship in full', () => {
		expect(shortfall(stockBySku([tShirtOrder]), 'SKU03MP', 150)).toBe(60);
		const stock = stockBySku([tShirtOrder], addProduction({}, 'SKU03MP', 60));
		expect(stock.get('SKU03MP')).toMatchObject({ produced: 150, available: 150 });
		expect(shortfall(stock, 'SKU03MP', 150)).toBe(0);
	});

	it('accepts only whole numbers from 1 to 10000', () => {
		expect(productionUnitsError(60)).toBeNull();
		expect(productionUnitsError(10000)).toBeNull();
		for (const wrong of [0, -5, 2.5, 10001, null, undefined, Number.NaN]) expect(productionUnitsError(wrong)).not.toBeNull();
	});
});

describe('remembering the extra production', () => {
	it('is saved in the browser and loaded again', () => {
		const storage = memoryStorage();
		saveProduction({ SKU03MP: 60 }, storage);
		expect(loadProduction(storage)).toEqual({ SKU03MP: 60 });
	});

	it('is empty the first time, after a broken value, or when the storage is blocked', () => {
		expect(loadProduction(memoryStorage())).toEqual({});
		expect(loadProduction(null)).toEqual({});
		expect(loadProduction(memoryStorage({ 'hongkong.extraProduction': 'not json' }))).toEqual({});
		expect(loadProduction(memoryStorage({ 'hongkong.extraProduction': '[1,2]' }))).toEqual({});
		expect(loadProduction(blocked)).toEqual({});
		expect(() => saveProduction({ SKU03MP: 60 }, blocked)).not.toThrow();
	});

	it('drops values that are not whole positive numbers', () => {
		const storage = memoryStorage({ 'hongkong.extraProduction': '{"SKU03MP":60,"SKU02LW":-3,"SKU01SB":"x","SKU01MW":1.5}' });
		expect(loadProduction(storage)).toEqual({ SKU03MP: 60 });
	});
});
