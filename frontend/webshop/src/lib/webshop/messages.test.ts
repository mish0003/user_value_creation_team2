import { describe, expect, it } from 'vitest';
import * as messages from './messages';

describe('fieldsToFix', () => {
	it('names every wrong field once, in normal words', () => {
		expect(messages.fieldsToFix(['delivery_address.city', 'lines.0.quantity', 'lines.1.quantity'])).toBe(
			'Check the city. Check the quantity of your gifts.'
		);
	});

	it('gives a general message for a field it does not know', () => {
		expect(messages.fieldsToFix(['something_new'])).toBe('Please check your details.');
	});
});

describe('messages', () => {
	it('never show a technical word to the customer', () => {
		expect(JSON.stringify(messages)).not.toMatch(/gateway|localhost|control tower|warehouse|http|running/i);
	});
});
