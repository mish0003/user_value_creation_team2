import {
	addToCart,
	itemCount,
	lowerToAvailable,
	removeLine,
	setPhoto,
	setQuantity,
	setText,
	upgradeStoredLines,
	type CartLine,
	type Shortfall
} from './cart';

const STORAGE_KEY = 'webshop.cart';

function readStoredLines(): CartLine[] {
	try {
		const storedText = localStorage.getItem(STORAGE_KEY);
		return storedText ? upgradeStoredLines(JSON.parse(storedText)) : [];
	} catch {
		// No localStorage (server-side rendering, private mode) or a damaged value: start with an empty order
		return [];
	}
}

/**
 * The products the customer is about to order (US-WS-04), with their photo and text (US-WS-05), kept in this
 * browser so a reload or logging in does not empty it. It is cleared when the order is placed.
 */
class Cart {
	#lines = $state<CartLine[]>(readStoredLines());

	get lines(): CartLine[] {
		return this.#lines;
	}

	get itemCount(): number {
		return itemCount(this.#lines);
	}

	add(sku: string, quantity: number) {
		this.#save(addToCart(this.#lines, sku, quantity));
	}

	setQuantity(id: string, quantity: number) {
		this.#save(setQuantity(this.#lines, id, quantity));
	}

	setPhoto(id: string, photoFile: string | null) {
		this.#save(setPhoto(this.#lines, id, photoFile));
	}

	setText(id: string, text: string) {
		this.#save(setText(this.#lines, id, text));
	}

	remove(id: string) {
		this.#save(removeLine(this.#lines, id));
	}

	lowerToAvailable(shortfalls: Shortfall[]) {
		this.#save(lowerToAvailable(this.#lines, shortfalls));
	}

	clear() {
		this.#save([]);
	}

	#save(lines: CartLine[]) {
		this.#lines = lines;
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
		} catch {
			// Storage can be unavailable; the order then lasts until the tab is closed.
		}
	}
}

export const cart = new Cart();
