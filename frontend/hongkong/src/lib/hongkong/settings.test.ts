import { describe, it, expect, vi } from 'vitest';
import { describeLeadTime, loadLeadTime, plannedDispatchFor, saveLeadTime } from './settings.js';

function answer(status: number, body: unknown) {
	return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

const defaultSetting = { lead_time_days: 21, default_lead_time_days: 21, updated_at: null };

describe('loadLeadTime (US-HK-08)', () => {
	it('loads the lead time through the gateway', async () => {
		const request = vi.fn().mockReturnValue(answer(200, { data: defaultSetting }));

		expect(await loadLeadTime(request)).toEqual({ kind: 'found', setting: defaultSetting });
		expect(request.mock.calls[0][0]).toMatch(/\/hongkong\/api\/settings$/);
	});

	it('says so when the gateway cannot be reached', async () => {
		const request = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
		const result = await loadLeadTime(request);
		expect(result.kind).toBe('error');
		expect(result.kind === 'error' && result.message).toMatch(/could not be reached/);
	});
});

describe('saveLeadTime (US-HK-08)', () => {
	it('sends the new lead time with PUT and confirms what it means', async () => {
		const saved = { lead_time_days: 14, default_lead_time_days: 21, updated_at: '2026-12-08T10:00:00.000Z' };
		const request = vi.fn().mockReturnValue(answer(200, { data: saved }));

		const outcome = await saveLeadTime(14, request);

		expect(request.mock.calls[0][1].method).toBe('PUT');
		expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ lead_time_days: 14 });
		expect(outcome).toEqual({
			kind: 'success',
			message:
				'Lead time saved: 14 days (2 weeks). New purchase orders get a planned dispatch date 14 days after they arrive. Every dispatch from now on, also of purchase orders already waiting, gets an expected arrival 14 days after the dispatch.',
			setting: saved
		});
	});

	it('shows the field message when the service refuses the value', async () => {
		const request = vi.fn().mockReturnValue(
			answer(400, { error: { code: 'VALIDATION_ERROR', message: 'One or more fields are missing or have the wrong format', details: [{ field: 'lead_time_days', message: 'lead_time_days must be at most 120' }] } })
		);
		expect(await saveLeadTime(200, request)).toEqual({ kind: 'error', message: 'lead_time_days must be at most 120' });
	});
});

describe('describeLeadTime', () => {
	it('shows whole weeks next to the days', () => {
		expect(describeLeadTime(21)).toBe('21 days (3 weeks)');
		expect(describeLeadTime(7)).toBe('7 days (1 week)');
		expect(describeLeadTime(10)).toBe('10 days');
	});
});

describe('plannedDispatchFor', () => {
	it('adds the lead time to the day the purchase order arrives, in UTC', () => {
		expect(plannedDispatchFor(new Date('2026-12-03T02:00:00Z'), 21)).toBe('2026-12-24');
		expect(plannedDispatchFor(new Date('2026-12-31T23:30:00Z'), 14)).toBe('2027-01-14');
	});
});
