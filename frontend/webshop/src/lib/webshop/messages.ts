// The error messages a customer sees, in normal words: never a technical reason, such as an address, a status
// code or the name of another service. The technical reason is for the team and stays in the answer of the API.

export const SOMETHING_WRONG = 'Something went wrong. Please try again in a few minutes.';
// The connection was lost while confirming: the order may have been placed, so the customer checks that first
export const ORDER_UNSURE = "We're not sure your order went through. Check My orders before you try again.";
export const NO_PRODUCTS = "We can't load the gifts right now. Please try again later.";
export const NO_ORDERS = "We can't load your orders right now. Please try again later.";
export const NO_ORDER = "We can't load this order right now. Please try again later.";
export const ORDER_NOT_FOUND = "We can't find this order.";
export const PHOTO_NOT_UPLOADED = "Your photo didn't upload. Please try again.";
export const CHECK_DETAILS = 'Please check your details.';

// What to fix when the web shop refuses a field of the order. The key is the last part of the field name.
const FIELD_TEXTS: Record<string, string> = {
	recipient_name: 'Check the name.',
	street: 'Check the street.',
	house_number: 'Check the house number.',
	postal_code: 'Check the postal code.',
	city: 'Check the city.',
	country: 'Use 2 letters for the country, for example NL.',
	phone: 'Enter a valid phone number, for example +31 6 12345678.',
	required_delivery_date: 'Choose a later delivery date.',
	quantity: 'Check the quantity of your gifts.',
	text: 'Make the text to print shorter.',
	photo_file: 'Add your photo again.',
	sku: 'Remove the gift we no longer sell.'
};

export function fieldsToFix(fields: string[]): string {
	const texts = fields.map((field) => FIELD_TEXTS[field.split('.').at(-1) ?? '']).filter(Boolean);
	return [...new Set(texts)].join(' ') || CHECK_DETAILS;
}
