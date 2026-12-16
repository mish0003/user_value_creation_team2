import type { Customer, LoginResult } from './auth';

const STORAGE_KEY = 'webshop.session';

interface StoredSession {
	token: string;
	expiresAt: string;
	customer: Customer;
}

function readStoredSession(): StoredSession | null {
	try {
		const storedText = localStorage.getItem(STORAGE_KEY);
		if (storedText === null) {
			return null;
		}
		return JSON.parse(storedText) as StoredSession;
	} catch {
		// No localStorage (server-side rendering, private mode) or a damaged value: nobody is logged in
		return null;
	}
}

/**
 * The logged-in customer and their JWT, kept in this browser so a reload does not log the customer out (US-WS-02).
 * The token is sent with every request that needs a login. After 7 days it expires and the customer logs in again.
 */
class Session {
	#storedSession = $state<StoredSession | null>(readStoredSession());

	/** True when there is a session but its token has expired. */
	get isExpired(): boolean {
		if (this.#storedSession === null) {
			return false;
		}
		return new Date(this.#storedSession.expiresAt).getTime() <= Date.now();
	}

	/** The logged-in customer, or null when nobody is logged in (or the session expired). */
	get customer(): Customer | null {
		if (this.#storedSession === null || this.isExpired) {
			return null;
		}
		return this.#storedSession.customer;
	}

	get token(): string | null {
		if (this.#storedSession === null || this.isExpired) {
			return null;
		}
		return this.#storedSession.token;
	}

	start(loginResult: LoginResult) {
		this.#storedSession = {
			token: loginResult.token,
			expiresAt: loginResult.expires_at,
			customer: loginResult.customer
		};
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(this.#storedSession));
		} catch {
			// Storage can be unavailable (private mode); the session then lasts until the tab is closed.
		}
	}

	end() {
		this.#storedSession = null;
		try {
			localStorage.removeItem(STORAGE_KEY);
		} catch {
			// Nothing to remove.
		}
	}
}

export const session = new Session();
