import { api, GATEWAY_URL } from '#lib/api.js';

// One print job as the printing API returns it (contracts.md, section 5.2, plus sku and shipment_id)
export type PrintJob = {
	print_job_id: number;
	print_number: string; // printing's own number, e.g. PRN-000004
	order_number: string;
	line_number: number;
	sku: string;
	status: string;
	status_label: string; // readable name from the status table, e.g. Ready to print (#280)
	shipment_id: string | null;
	expected_repair_at: string | null; // only during a machine breakdown (US-PR-07)
	has_photo: boolean; // the customer added a photo; otherwise only text (#280)
	updated_at: string;
};

// #280: the address of the customer photo, used for the small photo in the queue.
// The browser keeps it in its cache, so the auto-refresh does not download it again.
export function photoAddress(printJobId: number): string {
	return `${GATEWAY_URL}/printing/api/print-jobs/${printJobId}/photo`;
}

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

// Shown when printing (or the gateway) cannot be reached at all
export const NOT_REACHABLE_MESSAGE = 'Printing could not be reached. Nothing was changed. Please try again.';

type PostResult<T> = { ok: true; data: T } | { ok: false; message: string };

// What every button action returns: whether the control tower was told, and the warning when that failed
type ActionAnswer = { control_tower_notified: boolean; warning: string };

// "Printed / ready to ship" also returns whether DHL is booked, and how many jobs of the order are still open
type PrintedAnswer = ActionAnswer & { jobs_still_to_print: number; dhl_booked: boolean; print_job: PrintJob };

// Sends one button action to the printing API. It never throws: a failed network call or an error answer
// becomes { ok: false, message }, so the page can always show a message and free the button again.
// We use fetch here instead of api(), because we need the error message from the answer body.
export async function postToPrinting<T = ActionAnswer>(path: string, data?: object): Promise<PostResult<T>> {
	let response: Response;
	try {
		response = await fetch(`${GATEWAY_URL}/printing/api/print-jobs${path}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: data ? JSON.stringify({ data }) : undefined
		});
	} catch {
		return { ok: false, message: NOT_REACHABLE_MESSAGE };
	}

	const body = await response.json().catch(() => null);
	if (!response.ok) {
		// e.g. 409 INVALID_STATUS or 404 NOT_FOUND
		return { ok: false, message: body?.error?.message ?? `${response.status} ${response.statusText}` };
	}
	return { ok: true, data: body?.data };
}

// The "Printed / ready to ship" button (T18): books DHL and tells the control tower
export async function markPrinted(printJob: PrintJob): Promise<MarkPrintedOutcome> {
	const result = await postToPrinting<PrintedAnswer>(`/${printJob.print_job_id}/printed`);
	if (!result.ok) {
		return { kind: 'error', message: result.message };
	}

	// US-PR-09: DHL is booked once per order, so first check if other jobs of the order are still open.
	// This comes before the warning check, because nothing was sent to the control tower yet (that is not an error).
	const jobsStillToPrint = result.data.jobs_still_to_print;
	if (jobsStillToPrint > 0) {
		return {
			kind: 'success',
			message: `Order ${printJob.order_number} line ${printJob.line_number} is printed. Waiting for ${jobsStillToPrint} more print job(s) of this order before DHL is booked.`
		};
	}

	if (!result.data.dhl_booked || !result.data.control_tower_notified) {
		// E2: DHL was not reachable, or E3: the booking worked but the control tower was not reachable.
		// Both are sent again automatically (S3-19, #288); the backend says which one in the warning.
		return { kind: 'warning', message: result.data.warning };
	}
	return {
		kind: 'success',
		message: `Order ${printJob.order_number} is ready to ship as one package (DHL shipment ${result.data.print_job.shipment_id}).`
	};
}

// The "Start printing" button (US-PR-05): ready_to_print -> started, and tells the control tower
export async function startPrinting(printJob: PrintJob): Promise<MarkPrintedOutcome> {
	const result = await postToPrinting(`/${printJob.print_job_id}/start`);
	if (!result.ok) {
		return { kind: 'error', message: result.message };
	}

	if (!result.data.control_tower_notified) {
		// The job is started, but the control tower was not reachable
		return { kind: 'warning', message: result.data.warning };
	}
	return {
		kind: 'success',
		message: `Printing started for order ${printJob.order_number} line ${printJob.line_number}.`
	};
}

// #280: the queue reloads itself, so new jobs and changes by other operators show up without reloading the page
export const QUEUE_REFRESH_MS = 15_000;

// No automatic reload while the operator is busy with a button (start, printed, breakdown or repair):
// the list would change under the mouse, and the button's own reload comes right after anyway
export function canAutoRefresh(busyPrintJobId: number | null, isReporting: boolean): boolean {
	return busyPrintJobId === null && !isReporting;
}

// The time of the last reload, in Dutch time like the rest of the project, e.g. 14:05:12
export function formatUpdateTime(date: Date): string {
	return date.toLocaleTimeString('en-GB', { timeZone: 'Europe/Amsterdam' });
}

// #280: the live numbers in the top bar
export type QueueCounts = {
	toPrint: number; // blanks are ready, nobody started yet
	printing: number; // being printed now
	printedToday: number; // printed today
	problems: number; // stopped by a machine breakdown
};

// "Printed today" uses the last change of a printed job,
// because printing does not store the exact print time yet (that comes with the chart, #281).
function isPrintedToday(printJob: PrintJob, now: Date): boolean {
	return printJob.status === 'printed' && new Date(printJob.updated_at).toDateString() === now.toDateString();
}

// Counts the print jobs for the top bar
export function queueCounts(printJobs: PrintJob[], now = new Date()): QueueCounts {
	const count = (status: string) => printJobs.filter((job) => job.status === status).length;
	return {
		toPrint: count('ready_to_print'),
		printing: count('started'),
		printedToday: printJobs.filter((job) => isPrintedToday(job, now)).length,
		problems: count('machine_breakdown')
	};
}

// #280: the tabs above the queue. "All" stays, so the operator can always see everything.
export type QueueTab = 'all' | 'to_print' | 'printing' | 'waiting' | 'done_today';

export const QUEUE_TABS: { id: QueueTab; label: string }[] = [
	{ id: 'all', label: 'All' },
	{ id: 'to_print', label: 'To print' },
	{ id: 'printing', label: 'Printing' },
	{ id: 'waiting', label: 'Waiting for blanks' },
	{ id: 'done_today', label: 'Done today' }
];

// Does this print job belong in the tab?
export function isInTab(printJob: PrintJob, tab: QueueTab, now = new Date()): boolean {
	switch (tab) {
		case 'to_print':
			return printJob.status === 'ready_to_print';
		case 'printing':
			return printJob.status === 'started';
		case 'waiting':
			return printJob.status === 'waiting_for_blanks';
		case 'done_today':
			return isPrintedToday(printJob, now);
		default:
			return true; // 'all'
	}
}

// The number on a tab: how many print jobs are in it (the same way of counting as the top bar)
export function countInTab(printJobs: PrintJob[], tab: QueueTab, now = new Date()): number {
	return printJobs.filter((job) => isInTab(job, tab, now)).length;
}

// The order cards a tab shows: every order with at least one job in that tab, and on each card
// only the jobs that fit the tab. The counts stay those of the whole order, so "2 / 3 printed" stays correct.
export function ordersInTab(orders: OrderGroup[], tab: QueueTab, now = new Date()): OrderGroup[] {
	return orders
		.map((order) => ({ ...order, printJobs: order.printJobs.filter((job) => isInTab(job, tab, now)) }))
		.filter((order) => order.printJobs.length > 0);
}

// #280: one card in the queue = one order with all its print jobs
export type OrderGroup = {
	orderNumber: string;
	printJobs: PrintJob[];
	totalCount: number; // all jobs of the order, also when a tab shows only some of them
	printedCount: number; // shown as "1 / 3 printed"
	isAllPrinted: boolean; // calm green check, the order is done
	hasProblem: boolean; // red edge: a job is stopped by a machine breakdown
	shipmentId: string | null; // DHL books one package per order (US-PR-09)
};

// Groups the print jobs per order. The orders keep the order of the API list,
// so the oldest order stays on top.
export function groupByOrder(printJobs: PrintJob[]): OrderGroup[] {
	const groups: OrderGroup[] = [];
	for (const printJob of printJobs) {
		let group = groups.find((existing) => existing.orderNumber === printJob.order_number);
		if (!group) {
			group = {
				orderNumber: printJob.order_number,
				printJobs: [],
				totalCount: 0,
				printedCount: 0,
				isAllPrinted: false,
				hasProblem: false,
				shipmentId: null
			};
			groups.push(group);
		}
		group.printJobs.push(printJob);
		group.totalCount += 1;
		if (printJob.status === 'printed') group.printedCount += 1;
		if (printJob.status === 'machine_breakdown') group.hasProblem = true;
		if (printJob.shipment_id) group.shipmentId = printJob.shipment_id;
	}
	for (const group of groups) {
		group.isAllPrinted = group.printedCount === group.totalCount;
	}
	return groups;
}

// #280: the one job the operator should do next, shown in the "Next up" card.
// The API list already has the oldest job first, so we take the first one that fits:
// first a job that can be started; if there is none, a job that is being printed and can be finished.
export function nextUpJob(printJobs: PrintJob[]): PrintJob | null {
	return (
		printJobs.find((job) => canStartPrinting(job)) ??
		printJobs.find((job) => job.status === 'started') ??
		null
	);
}

// #280: what the red breakdown banner shows
export type BreakdownSummary = {
	stoppedCount: number; // print jobs with a machine breakdown
	repairAt: Date | null; // the latest expected repair time: then every stopped job can go on
};

// Null when no job has a breakdown, so the banner only shows when there is a problem (ISA-101: colour only for problems)
export function breakdownSummary(printJobs: PrintJob[]): BreakdownSummary | null {
	const stoppedJobs = printJobs.filter((job) => job.status === 'machine_breakdown');
	if (stoppedJobs.length === 0) {
		return null;
	}
	const repairTimes = stoppedJobs
		.filter((job) => job.expected_repair_at !== null)
		.map((job) => new Date(job.expected_repair_at as string).getTime());
	return {
		stoppedCount: stoppedJobs.length,
		repairAt: repairTimes.length > 0 ? new Date(Math.max(...repairTimes)) : null
	};
}

// The countdown in the banner, e.g. "in 1 h 11 min", "in 5 min" or "12 min late"
export function formatTimeLeft(repairAt: Date, now = new Date()): string {
	const minutesLeft = Math.round((repairAt.getTime() - now.getTime()) / 60_000);
	const minutes = Math.abs(minutesLeft);
	const text = minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
	return minutesLeft >= 0 ? `in ${text}` : `${text} late`;
}

// #280: the search box. Turns what was typed into a print number:
// " prn-000073 " -> "PRN-000073", and only the number "73" -> "PRN-000073". Null when it is no print number.
export function toPrintNumber(searchText: string): string | null {
	const text = searchText.trim().toUpperCase().replace(/^PRN-?/, '');
	if (!/^\d{1,6}$/.test(text)) {
		return null;
	}
	return `PRN-${text.padStart(6, '0')}`;
}

// Finds the print job for the search box in the list the queue already has, or null when there is none
export function findByPrintNumber(printJobs: PrintJob[], searchText: string): PrintJob | null {
	const printNumber = toPrintNumber(searchText);
	return printJobs.find((job) => job.print_number === printNumber) ?? null;
}

// "Start printing" only works when the blanks are ready
export function canStartPrinting(printJob: PrintJob): boolean {
	return printJob.status === 'ready_to_print';
}

// US-PR-09: a printed job has no shipment yet while other jobs of the same order are not printed.
// Then there is nothing to retry: DHL is booked automatically when the last job of the order is printed.
export function isWaitingForOtherJobs(printJob: PrintJob, allPrintJobs: PrintJob[]): boolean {
	if (printJob.status !== 'printed' || printJob.shipment_id !== null) {
		return false;
	}
	return allPrintJobs.some(
		(otherJob) => otherJob.order_number === printJob.order_number && otherJob.status !== 'printed'
	);
}

// S3-19: the whole order is printed, but DHL has not confirmed the booking yet (DHL was not reachable, E2).
// Nothing to click: the outbox sends the booking again by itself until DHL has it.
export function isWaitingForDhlBooking(printJob: PrintJob, allPrintJobs: PrintJob[]): boolean {
	return (
		printJob.status === 'printed' &&
		printJob.shipment_id === null &&
		!isWaitingForOtherJobs(printJob, allPrintJobs)
	);
}

// The button is only useful for a job that is being printed (S3-19: a failed DHL booking is retried automatically)
export function canMarkPrinted(printJob: PrintJob): boolean {
	return printJob.status === 'started';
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

	const result = await postToPrinting('/repaired', { print_job_ids: printJobIds });
	if (!result.ok) {
		return { kind: 'error', message: result.message };
	}

	if (!result.data.control_tower_notified) {
		return { kind: 'warning', message: result.data.warning };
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

// True when the date-time field holds a real time. An empty field would make toISOString() crash (review of #228).
export function isValidRepairTime(repairTime: string): boolean {
	return repairTime !== '' && !Number.isNaN(new Date(repairTime).getTime());
}

// "Report machine breakdown" (US-PR-07): the chosen jobs get status machine_breakdown, and the control tower is told.
// repairTime is the value of the date-time field (local time); toISOString() turns it into UTC for the API.
export async function reportBreakdown(printJobIds: number[], repairTime: string): Promise<MarkPrintedOutcome> {
	if (printJobIds.length === 0) {
		return { kind: 'error', message: 'Choose at least one affected print job.' };
	}
	if (!isValidRepairTime(repairTime)) {
		return { kind: 'error', message: 'Choose the expected repair time.' };
	}

	const result = await postToPrinting('/breakdown', {
		print_job_ids: printJobIds,
		expected_repair_at: new Date(repairTime).toISOString()
	});
	if (!result.ok) {
		// e.g. 400 repair time in the past, or 409 a job that is already printed
		return { kind: 'error', message: result.message };
	}

	if (!result.data.control_tower_notified) {
		return { kind: 'warning', message: result.data.warning };
	}
	return {
		kind: 'success',
		message: `Machine breakdown reported for ${printJobIds.length} print job(s). The control tower is informed.`
	};
}
