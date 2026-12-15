// "Produce more" on the catalog: the supplier makes extra units of a SKU, so a shortage can be shipped in full.
// DEMO STOCK, like the produced numbers in blanks.ts: the Hong Kong service keeps no stock yet, so the extra units
// are remembered in this browser (localStorage). "Reset demo stock" clears them for the next demo.
// Browser storage can be blocked, so every access is wrapped in try/catch.

// Extra units produced per SKU, e.g. { SKU03MP: 60 }
export type ExtraProduction = Record<string, number>;

const STORAGE_KEY = 'hongkong.extraProduction';
export const MAX_PRODUCTION_UNITS = 10000;

type ProductionStorage = Pick<Storage, 'getItem' | 'setItem'>;

function browserStorage(): ProductionStorage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

export function loadProduction(storage: ProductionStorage | null = browserStorage()): ExtraProduction {
	try {
		const saved: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? '{}');
		if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
		// Keep only whole positive numbers, so a broken value cannot break the catalog
		return Object.fromEntries(
			Object.entries(saved).filter(([, units]) => Number.isInteger(units) && (units as number) > 0)
		) as ExtraProduction;
	} catch {
		return {};
	}
}

export function saveProduction(production: ExtraProduction, storage: ProductionStorage | null = browserStorage()): void {
	try {
		storage?.setItem(STORAGE_KEY, JSON.stringify(production));
	} catch {
		// Not remembered; the page still shows it until it is reloaded
	}
}

// What is wrong with the number of units to produce, or null when it is fine
export function productionUnitsError(units: number | null | undefined): string | null {
	if (units === null || units === undefined || !Number.isInteger(units) || units < 1 || units > MAX_PRODUCTION_UNITS) {
		return `Enter a whole number of units from 1 to ${MAX_PRODUCTION_UNITS}.`;
	}
	return null;
}

// The extra production after making more units of one SKU (a new object, the old one is not changed)
export function addProduction(production: ExtraProduction, sku: string, units: number): ExtraProduction {
	return { ...production, [sku]: (production[sku] ?? 0) + units };
}
