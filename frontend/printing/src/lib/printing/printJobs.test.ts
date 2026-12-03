import { describe, it, expect } from 'vitest';
import { canStartPrinting, canMarkPrinted, type PrintJob } from './printJobs';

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
