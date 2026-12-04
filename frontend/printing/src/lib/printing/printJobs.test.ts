import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	canStartPrinting,
	canMarkPrinted,
	canBeAffectedByBreakdown,
	canBeRepaired,
	defaultRepairTime,
	isValidRepairTime,
	reportBreakdown,
	markPrinted,
	NOT_REACHABLE_MESSAGE,
	type PrintJob
} from './printJobs';

// A print job as the API returns it; each test changes only what it needs
function printJob(changes: Partial<PrintJob>): PrintJob {
	return {
		print_job_id: 4,
		print_number: 'PRN-000004',
		order_number: 'ORD-2026-000104',
		line_number: 1,
		sku: 'SKU02LW',
		status: 'waiting_for_blanks',
		shipment_id: null,
		expected_repair_at: null,
		updated_at: '2026-12-03T08:00:00.000Z',
		...changes
	};
}

describe('which button a print job shows', () => {
	it('shows no button while the blanks are not ready', () => {
		const job = printJob({ status: 'waiting_for_blanks' });
		expect(canStartPrinting(job)).toBe(false);
		expect(canMarkPrinted(job)).toBe(false);
	});

	it('shows "Start printing" when the blanks are ready', () => {
		expect(canStartPrinting(printJob({ status: 'ready_to_print' }))).toBe(true);
	});

	it('shows "Printed / ready to ship" while printing', () => {
		expect(canMarkPrinted(printJob({ status: 'started' }))).toBe(true);
	});

	it('shows "Retry DHL booking" for a printed job without a shipment', () => {
		expect(canMarkPrinted(printJob({ status: 'printed', shipment_id: null }))).toBe(true);
	});

	it('shows no button when the job is printed and booked', () => {
		expect(canMarkPrinted(printJob({ status: 'printed', shipment_id: 'SHP-000304' }))).toBe(false);
	});
});

describe('machine breakdown (US-PR-07)', () => {
	it('can affect every job that is not printed yet', () => {
		expect(canBeAffectedByBreakdown(printJob({ status: 'waiting_for_blanks' }))).toBe(true);
		expect(canBeAffectedByBreakdown(printJob({ status: 'ready_to_print' }))).toBe(true);
		expect(canBeAffectedByBreakdown(printJob({ status: 'started' }))).toBe(true);
	});

	it('cannot affect a printed job or a job that is already broken', () => {
		expect(canBeAffectedByBreakdown(printJob({ status: 'printed' }))).toBe(false);
		expect(canBeAffectedByBreakdown(printJob({ status: 'machine_breakdown' }))).toBe(false);
	});

	it('suggests a repair time 2 hours from now, in the date-time field format', () => {
		expect(defaultRepairTime(new Date(2026, 11, 3, 9, 5))).toBe('2026-12-03T11:05');
	});
});

describe('machine repaired (US-PR-08)', () => {
	it('can only repair a job with a machine breakdown', () => {
		expect(canBeRepaired(printJob({ status: 'machine_breakdown' }))).toBe(true);
		expect(canBeRepaired(printJob({ status: 'started' }))).toBe(false);
	});
});

// Review of #228: an empty repair time or a failed network call must give a message, never a crash
describe('buttons never get stuck', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('only accepts a real repair time', () => {
		expect(isValidRepairTime('2026-12-03T14:00')).toBe(true);
		expect(isValidRepairTime('')).toBe(false);
		expect(isValidRepairTime('tomorrow')).toBe(false);
	});

	it('gives a message instead of crashing when the repair time field is empty', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);

		const outcome = await reportBreakdown([4], '');

		expect(outcome).toEqual({ kind: 'error', message: 'Choose the expected repair time.' });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('gives a message instead of crashing when printing cannot be reached', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));

		const outcome = await markPrinted(printJob({ status: 'started' }));

		expect(outcome).toEqual({ kind: 'error', message: NOT_REACHABLE_MESSAGE });
	});
});
