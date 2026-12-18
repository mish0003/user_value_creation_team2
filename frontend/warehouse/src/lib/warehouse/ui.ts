import type { StockRow } from './stock.js';

// The operator name is remembered in this browser. The warehouse has no login (SYS-02): the name is only
// saved with the stock movements. Browser storage can be blocked, so every access is wrapped in try/catch.
const OPERATOR_KEY = 'warehouse.operator';

type NameStorage = Pick<Storage, 'getItem' | 'setItem'>;

function browserStorage(): NameStorage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

export function loadOperatorName(storage: NameStorage | null = browserStorage()): string {
	try {
		return storage?.getItem(OPERATOR_KEY) ?? '';
	} catch {
		return '';
	}
}

export function saveOperatorName(name: string, storage: NameStorage | null = browserStorage()): void {
	try {
		storage?.setItem(OPERATOR_KEY, name);
	} catch {
		// Not remembered; the page still uses the name until it is reloaded
	}
}

// The numbers of the stock table that can change while the page is open
export const STOCK_NUMBER_FIELDS = [
	'quantity_hong_kong',
	'quantity_in_transit',
	'quantity_on_hand',
	'quantity_owned',
	'quantity_reserved',
	'available_quantity',
	'reorder_point'
] as const;

export type StockNumberField = (typeof STOCK_NUMBER_FIELDS)[number];

// The cells whose number changed between two loads of the stock table, as "SKU:field" keys,
// so only those cells light up. A SKU that is new or gone is not a change of a number.
export function changedStockCells(before: StockRow[], after: StockRow[]): string[] {
	const old = new Map(before.map((row) => [row.sku, row]));
	const changed: string[] = [];
	for (const row of after) {
		const previous = old.get(row.sku);
		if (!previous) continue;
		for (const field of STOCK_NUMBER_FIELDS) {
			if (previous[field] !== row[field]) changed.push(`${row.sku}:${field}`);
		}
	}
	return changed;
}

// Stock search (S3-15): a row matches when its SKU, name, size and colour together contain every typed word,
// ignoring capitals, so "02lw" and "mug white" both find SKU02LW. An empty search matches every row.
export function matchesStockSearch(row: StockRow, search: string): boolean {
	const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const text = [row.sku, row.name, row.size, row.colour].filter(Boolean).join(' ').toLowerCase();
	return words.every((word) => text.includes(word));
}
