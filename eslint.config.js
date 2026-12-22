// Our coding standards, checked for every backend and frontend (S3-08).
// Run it from the main folder with `npm run lint`. The pipeline runs the same command.
import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';

export default defineConfig(
	// Generated files and files that are not our code
	globalIgnores(['**/node_modules/', '**/dist/', '**/build/', '**/.svelte-kit/', '**/generated/', 'assignment/', 'products/']),

	// The standard rules, which find common mistakes
	js.configs.recommended,
	ts.configs.recommended,
	svelte.configs.recommended,

	{
		languageOptions: { globals: { ...globals.node, ...globals.browser } },
		// Report an eslint-disable comment that is no longer needed
		linterOptions: { reportUnusedDisableDirectives: 'error' }
	},
	{ files: ['**/*.svelte', '**/*.svelte.ts'], languageOptions: { parserOptions: { parser: ts.parser } } },

	{
		rules: {
			// Use === and !==. Only `== null` is allowed, because it checks null and undefined together.
			eqeqeq: ['error', 'always', { null: 'ignore' }],
			'no-var': 'error',
			// No unused variables, parameters or imports. Start the name with _ when it has to be there, like _next in Express.
			'@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
			// No `any`: give the data a type
			'@typescript-eslint/no-explicit-any': 'error'
		}
	},
	{
		// Names: camelCase for functions and variables, PascalCase for types, UPPER_CASE for fixed values
		files: ['**/*.ts', '**/*.svelte'],
		rules: {
			'@typescript-eslint/naming-convention': [
				'error',
				{ selector: 'function', format: ['camelCase'] },
				{ selector: 'typeLike', format: ['PascalCase'] },
				{ selector: 'variable', format: ['camelCase', 'PascalCase', 'UPPER_CASE'], leadingUnderscore: 'allow' },
				// Fields taken from an API message keep the name from contracts.md, like order_number
				{ selector: 'variable', modifiers: ['destructured'], format: null }
			]
		}
	},
	{
		files: ['**/*.svelte'],
		rules: {
			// $props and $derived use `let`, so Svelte has its own version of this rule
			'prefer-const': 'off',
			'svelte/prefer-const': 'error',
			// Only needed when an app runs in a subfolder of a website, and ours do not
			'svelte/no-navigation-without-resolve': 'off'
		}
	},
	// TypeScript already finds names that do not exist
	{ files: ['**/*.ts', '**/*.svelte'], rules: { 'no-undef': 'off' } }
);
