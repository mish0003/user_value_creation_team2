import { api, GATEWAY_URL } from '#lib/api.js';

// One print job as the printing API returns it (contracts.md, section 5.2, plus sku and shipment_id)
export type PrintJob = {
	print_job_id: number;
	print_number: string; // printing's own number, e.g. PRN-000004
	order_number: string;
	line_number: number;
	sku: string;
	status: string;
	shipment_id: string | null;
	expected_repair_at: string | null; // only during a machine breakdown (US-PR-07)
	updated_at: string;
};

// What the page shows after the "Printed / ready to ship" button
export type MarkPrintedOutcome = {
	kind: 'success' | 'warning' | 'error';
	message: string;
};

// All print jobs, oldest first (US-PR-03). Goes through the API gateway: /printing/... -> printing service.
export async function loadPrintJobs(): Promise<PrintJob[]> {
	const body = await api('/printing/api/print-jobs');
	return body.data.print_jobs;
}

// The "Printed / ready to ship" button (T18): books DHL and tells the control tower.
// We use fetch here instead of api(), because we need the error message from the answer body.
export async function markPrinted(printJob: PrintJob): Promise<MarkPrintedOutcome> {
	const response = await fetch(`${GATEWAY_URL}/printing/api/print-jobs/${printJob.print_job_id}/printed`, {
		method: 'POST',
	});
	const body = await response.json().catch(() => null);

	if (!response.ok) {
		// e.g. 502 BOOKING_FAILED (DHL not reachable) or 409 INVALID_STATUS
		const message = body?.error?.message ?? `${response.status} ${response.statusText}`;
		return { kind: 'error', message };
	}

	const shipmentId = body.data.print_job.shipment_id;
	if (!body.data.control_tower_notified) {
		// E3: the booking worked, but the control tower was not reachable
		return { kind: 'warning', message: body.data.warning };
	}
	return {
		kind: 'success',
		message: `Order ${printJob.order_number} line ${printJob.line_number} is ready to ship (DHL shipment ${shipmentId}).`,
	};
}

// The "Start printing" button (US-PR-05): ready_to_print -> started, and tells the control tower
export async function startPrinting(printJob: PrintJob): Promise<MarkPrintedOutcome> {
	const response = await fetch(`${GATEWAY_URL}/printing/api/print-jobs/${printJob.print_job_id}/start`, {
		method: 'POST',
	});
	const body = await response.json().catch(() => null);

	if (!response.ok) {
		const message = body?.error?.message ?? `${response.status} ${response.statusText}`;
		return { kind: 'error', message };
	}
	if (!body.data.control_tower_notified) {
		// The job is started, but the control tower was not reachable
		return { kind: 'warning', message: body.data.warning };
	}
	return {
		kind: 'success',
		message: `Printing started for order ${printJob.order_number} line ${printJob.line_number}.`,
	};
}

// "Start printing" only works when the blanks are ready
export function canStartPrinting(printJob: PrintJob): boolean {
	return printJob.status === 'ready_to_print';
}

// The button is only useful for a job that is being printed, or a printed job whose DHL booking failed (E2 retry)
export function canMarkPrinted(printJob: PrintJob): boolean {
	return printJob.status === 'started' || (printJob.status === 'printed' && printJob.shipment_id === null);
}

// US-PR-07: a broken machine delays every job that is not printed yet
export function canBeAffectedByBreakdown(printJob: PrintJob): boolean {
	return ['waiting_for_blanks', 'ready_to_print', 'started'].includes(printJob.status);
}

// US-PR-08: only a job with a machine breakdown can be repaired
export function canBeRepaired(printJob: PrintJob): boolean {
	return printJob.status === 'machine_breakdown';
}

// "Machine repaired" (US-PR-08): the chosen jobs go back to their old status, and the control tower is told
export async function reportRepaired(printJobIds: number[]): Promise<MarkPrintedOutcome> {
	if (printJobIds.length === 0) {
		return { kind: 'error', message: 'Choose at least one repaired print job.' };
	}

	const response = await fetch(`${GATEWAY_URL}/printing/api/print-jobs/repaired`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ data: { print_job_ids: printJobIds } })
	});
	const body = await response.json().catch(() => null);

	if (!response.ok) {
		const message = body?.error?.message ?? `${response.status} ${response.statusText}`;
		return { kind: 'error', message };
	}
	if (!body.data.control_tower_notified) {
		return { kind: 'warning', message: body.data.warning };
	}
	return {
		kind: 'success',
		message: `Machine repaired for ${printJobIds.length} print job(s). They are back in the queue.`
	};
}

// The repair time field starts at "now + 2 hours", in the local format the date-time field uses (2026-12-03T14:00)
export function defaultRepairTime(now = new Date()): string {
	const later = new Date(now.getTime() + 2 * 60 * 60 * 1000);
	const twoDigits = (value: number) => String(value).padStart(2, '0');
	return (
		`${later.getFullYear()}-${twoDigits(later.getMonth() + 1)}-${twoDigits(later.getDate())}` +
		`T${twoDigits(later.getHours())}:${twoDigits(later.getMinutes())}`
	);
}

// "Report machine breakdown" (US-PR-07): the chosen jobs get status machine_breakdown, and the control tower is told.
// repairTime is the value of the date-time field (local time); toISOString() turns it into UTC for the API.
export async function reportBreakdown(printJobIds: number[], repairTime: string): Promise<MarkPrintedOutcome> {
	if (printJobIds.length === 0) {
		return { kind: 'error', message: 'Choose at least one affected print job.' };
	}

	const response = await fetch(`${GATEWAY_URL}/printing/api/print-jobs/breakdown`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			data: { print_job_ids: printJobIds, expected_repair_at: new Date(repairTime).toISOString() }
		})
	});
	const body = await response.json().catch(() => null);

	if (!response.ok) {
		// e.g. 400 repair time in the past, or 409 a job that is already printed
		const message = body?.error?.message ?? `${response.status} ${response.statusText}`;
		return { kind: 'error', message };
	}
	if (!body.data.control_tower_notified) {
		return { kind: 'warning', message: body.data.warning };
	}
	return {
		kind: 'success',
		message: `Machine breakdown reported for ${printJobIds.length} print job(s). The control tower is informed.`
	};
}
