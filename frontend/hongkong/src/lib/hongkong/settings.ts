import { GATEWAY_URL } from '#lib/api.js';

// The replenishment lead time (US-HK-08), requirement HK-05: configurable, default 3 weeks.
// Planned dispatch date of a new purchase order = date received + lead time.

export type LeadTimeSetting = {
	lead_time_days: number;
	default_lead_time_days: number;
	// When the supplier last changed it; null while the default is used
	updated_at: string | null;
};

// The limits the Hong Kong service checks too
export const MIN_LEAD_TIME_DAYS = 1;
export const MAX_LEAD_TIME_DAYS = 120;

export type SettingsResult =
	| { kind: 'found'; setting: LeadTimeSetting }
	| { kind: 'error'; message: string };

export type SaveOutcome =
	| { kind: 'success'; message: string; setting: LeadTimeSetting }
	| { kind: 'error'; message: string };

const SETTINGS_URL = `${GATEWAY_URL}/hongkong/api/settings`;

function unreachable(): { kind: 'error'; message: string } {
	return { kind: 'error', message: `The Hong Kong service could not be reached. Is the API gateway running on ${GATEWAY_URL}?` };
}

// The error message from the answer body: the field message for 400, otherwise the error message or the status
function errorMessage(response: Response, body: { error?: { message?: string; details?: { message?: string }[] } } | null) {
	return body?.error?.details?.[0]?.message ?? body?.error?.message ?? `${response.status} ${response.statusText}`;
}

// The current lead time. We use fetch here instead of api(), because we need the error message from the answer body.
export async function loadLeadTime(request: typeof fetch = fetch): Promise<SettingsResult> {
	let response: Response;
	try {
		response = await request(SETTINGS_URL);
	} catch {
		return unreachable();
	}
	const body = await response.json().catch(() => null);
	if (!response.ok) return { kind: 'error', message: errorMessage(response, body) };
	return { kind: 'found', setting: body.data };
}

// The Save button: stores a new lead time for purchase orders received from now on
export async function saveLeadTime(leadTimeDays: number, request: typeof fetch = fetch): Promise<SaveOutcome> {
	let response: Response;
	try {
		response = await request(SETTINGS_URL, {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ lead_time_days: leadTimeDays })
		});
	} catch {
		return unreachable();
	}
	const body = await response.json().catch(() => null);
	if (!response.ok) return { kind: 'error', message: errorMessage(response, body) };
	const setting: LeadTimeSetting = body.data;
	return {
		kind: 'success',
		message: `Lead time saved: ${describeLeadTime(setting.lead_time_days)}. New purchase orders get a planned dispatch date ${setting.lead_time_days} days after they arrive. Every dispatch from now on, also of purchase orders already waiting, gets an expected arrival ${setting.lead_time_days} days after the dispatch.`,
		setting
	};
}

// A lead time in days as the supplier reads it, e.g. 21 -> '21 days (3 weeks)', 10 -> '10 days'
export function describeLeadTime(days: number): string {
	const inDays = `${days} ${days === 1 ? 'day' : 'days'}`;
	if (days % 7 !== 0) return inDays;
	const weeks = days / 7;
	return `${inDays} (${weeks} ${weeks === 1 ? 'week' : 'weeks'})`;
}

// The planned dispatch date a purchase order received on that day would get, e.g. for the example on the page.
// In UTC, like the Hong Kong service.
export function plannedDispatchFor(receivedOn: Date, leadTimeDays: number): string {
	const date = new Date(Date.UTC(receivedOn.getUTCFullYear(), receivedOn.getUTCMonth(), receivedOn.getUTCDate()));
	date.setUTCDate(date.getUTCDate() + leadTimeDays);
	return date.toISOString().slice(0, 10);
}
