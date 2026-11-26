import { defineEnvVars } from '@sveltejs/kit/env';

// Environment variables of the printing frontend (SvelteKit 3 style).
// contracts.md says: read service addresses from environment variables, never hard-code them.
export const variables = defineEnvVars({
	PRINTING_API_URL: {
		public: true, // the browser needs it, because the page calls the API from the browser
		description: 'Address of the printing API, for example http://localhost:3004/api',
		// When the variable is not set, use the local printing API on port 3004
		schema: (value) => value || 'http://localhost:3004/api'
	}
});
