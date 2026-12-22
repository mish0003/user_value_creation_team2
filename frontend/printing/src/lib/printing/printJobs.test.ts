import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	canStartPrinting,
	queueCounts,
	groupByOrder,
	countInTab,
	ordersInTab,
	nextUpJob,
	photoAddress,
	breakdownSummary,
	formatTimeLeft,
	toPrintNumber,
	findByPrintNumber,
	QUEUE_REFRESH_MS,
	canAutoRefresh,
	formatUpdateTime,
	canMarkPrinted,
	isWaitingForDhlBooking,
	isWaitingForOtherJobs,
	canBeAffectedByBreakdown,
	canBeRepaired,
	defaultRepairTime,
	isValidRepairTime,
	reportBreakdown,
	markPrinted,
	NOT_REACHABLE_MESSAGE,
	type PrintJob,
	type QueueTab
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
		status_label: 'Waiting for blanks',
		shipment_id: null,
		expected_repair_at: null,
		has_photo: false,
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

	it('shows no button for a printed job without a shipment: the DHL booking is retried automatically (S3-19)', () => {
		expect(canMarkPrinted(printJob({ status: 'printed', shipment_id: null }))).toBe(false);
	});

	it('shows no button when the job is printed and booked', () => {
		expect(canMarkPrinted(printJob({ status: 'printed', shipment_id: 'SHP-000304' }))).toBe(false);
	});
});

// US-PR-09: one DHL booking per order, when the last print job of the order is printed
describe('one package per order (US-PR-09)', () => {
	const printedLine1 = printJob({ print_job_id: 4, line_number: 1, status: 'printed' });
	const startedLine2 = printJob({ print_job_id: 5, line_number: 2, status: 'started' });

	it('shows "Waiting for other jobs" while another job of the order is not printed', () => {
		const allJobs = [printedLine1, startedLine2];
		expect(isWaitingForOtherJobs(printedLine1, allJobs)).toBe(true);
		expect(isWaitingForDhlBooking(printedLine1, allJobs)).toBe(false);
	});

	it('shows "Waiting for DHL booking" when all jobs are printed but DHL has no booking yet (S3-19)', () => {
		const allJobs = [printedLine1, { ...startedLine2, status: 'printed' }];
		expect(isWaitingForOtherJobs(printedLine1, allJobs)).toBe(false);
		expect(isWaitingForDhlBooking(printedLine1, allJobs)).toBe(true);
	});

	it('shows no waiting text once the order has its DHL shipment', () => {
		const booked = { ...printedLine1, shipment_id: 'SHP-000320' };
		expect(isWaitingForDhlBooking(booked, [booked])).toBe(false);
	});

	it('does not wait for jobs of another order', () => {
		const otherOrder = printJob({ print_job_id: 9, order_number: 'ORD-2026-000999', status: 'started' });
		expect(isWaitingForOtherJobs(printedLine1, [printedLine1, otherOrder])).toBe(false);
	});

	it('says how many jobs are still to print, and no warning, when the order is not complete yet', async () => {
		vi.stubGlobal('fetch', fakeAnswer({ jobs_still_to_print: 1, control_tower_notified: false, warning: null }));

		const outcome = await markPrinted(printJob({ status: 'started' }));

		expect(outcome.kind).toBe('success');
		expect(outcome.message).toContain('Waiting for 1 more print job(s) of this order');
	});

	it('says the order is ready to ship when the last job is printed', async () => {
		vi.stubGlobal(
			'fetch',
			fakeAnswer({
				jobs_still_to_print: 0,
				dhl_booked: true,
				control_tower_notified: true,
				warning: null,
				print_job: { shipment_id: 'SHP-000320' }
			})
		);

		const outcome = await markPrinted(printJob({ status: 'started' }));

		expect(outcome).toEqual({
			kind: 'success',
			message: 'Order ORD-2026-000104 is ready to ship as one package (DHL shipment SHP-000320).'
		});
	});

	it('shows the warning when DHL is not reachable: printed, and the booking follows automatically (S3-19)', async () => {
		const warning = 'Printed. DHL is not reachable now; the shipment will be booked automatically.';
		vi.stubGlobal(
			'fetch',
			fakeAnswer({
				jobs_still_to_print: 0,
				dhl_booked: false,
				control_tower_notified: false,
				warning,
				print_job: { shipment_id: null }
			})
		);

		const outcome = await markPrinted(printJob({ status: 'started' }));

		expect(outcome).toEqual({ kind: 'warning', message: warning });
	});
});

// A fake fetch that answers 200 with the given data, like the printing API
function fakeAnswer(data: object) {
	return vi.fn().mockResolvedValue(new Response(JSON.stringify({ data }), { status: 200 }));
}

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

describe('the live numbers in the top bar (#280)', () => {
	it('counts what is left, what is running, what was printed today and the problems', () => {
		const now = new Date('2026-12-11T14:00:00');
		const jobs = [
			printJob({ status: 'ready_to_print' }),
			printJob({ status: 'ready_to_print' }),
			printJob({ status: 'started' }),
			printJob({ status: 'printed', updated_at: '2026-12-11T09:30:00' }),
			printJob({ status: 'printed', updated_at: '2026-12-10T16:00:00' }), // yesterday: not counted
			printJob({ status: 'machine_breakdown' }),
			printJob({ status: 'waiting_for_blanks' })
		];

		expect(queueCounts(jobs, now)).toEqual({ toPrint: 2, printing: 1, printedToday: 1, problems: 1 });
	});

	it('gives zeros for an empty queue', () => {
		expect(queueCounts([])).toEqual({ toPrint: 0, printing: 0, printedToday: 0, problems: 0 });
	});
});

describe('auto-refresh of the queue (#280)', () => {
	it('reloads every 15 seconds', () => {
		expect(QUEUE_REFRESH_MS).toBe(15_000);
	});

	it('reloads only when no button is busy', () => {
		expect(canAutoRefresh(null, false)).toBe(true);
		expect(canAutoRefresh(4, false)).toBe(false); // Start or Printed is being processed
		expect(canAutoRefresh(null, true)).toBe(false); // a breakdown or repair is being reported
	});

	it('shows the update time in Dutch time', () => {
		expect(formatUpdateTime(new Date('2026-12-11T13:05:12Z'))).toBe('14:05:12');
	});
});

describe('one card per order in the queue (#280)', () => {
	it('puts the jobs of one order together and counts the printed ones', () => {
		const jobs = [
			printJob({ print_job_id: 1, order_number: 'ORD-A', status: 'printed' }),
			printJob({ print_job_id: 2, order_number: 'ORD-B', status: 'ready_to_print' }),
			printJob({ print_job_id: 3, order_number: 'ORD-A', status: 'started' })
		];

		const groups = groupByOrder(jobs);

		expect(groups.map((group) => group.orderNumber)).toEqual(['ORD-A', 'ORD-B']); // same order as the API list
		expect(groups[0].printJobs.map((job) => job.print_job_id)).toEqual([1, 3]);
		expect(groups[0].printedCount).toBe(1);
		expect(groups[0].isAllPrinted).toBe(false);
	});

	it('marks a fully printed order as done and keeps its DHL shipment', () => {
		const jobs = [
			printJob({ status: 'printed', shipment_id: 'SHP-1' }),
			printJob({ status: 'printed', shipment_id: 'SHP-1' })
		];

		const [group] = groupByOrder(jobs);

		expect(group.isAllPrinted).toBe(true);
		expect(group.shipmentId).toBe('SHP-1');
	});

	it('flags an order with a machine breakdown', () => {
		const jobs = [
			printJob({ order_number: 'ORD-A', status: 'machine_breakdown' }),
			printJob({ order_number: 'ORD-B', status: 'started' })
		];

		const [broken, working] = groupByOrder(jobs);

		expect(broken.hasProblem).toBe(true);
		expect(working.hasProblem).toBe(false);
	});
});

describe('the tabs above the queue (#280)', () => {
	const now = new Date('2026-12-11T14:00:00');
	const jobs = [
		printJob({ order_number: 'ORD-A', status: 'ready_to_print' }),
		printJob({ order_number: 'ORD-A', status: 'printed', updated_at: '2026-12-11T09:30:00' }),
		printJob({ order_number: 'ORD-B', status: 'started' }),
		printJob({ order_number: 'ORD-C', status: 'waiting_for_blanks' }),
		printJob({ order_number: 'ORD-D', status: 'printed', updated_at: '2026-12-10T16:00:00' }) // yesterday
	];

	it('counts the print jobs per tab', () => {
		expect(countInTab(jobs, 'all', now)).toBe(5);
		expect(countInTab(jobs, 'to_print', now)).toBe(1);
		expect(countInTab(jobs, 'printing', now)).toBe(1);
		expect(countInTab(jobs, 'waiting', now)).toBe(1);
		expect(countInTab(jobs, 'done_today', now)).toBe(1); // the job from yesterday is not counted
	});

	it('shows an order when at least one of its jobs fits the tab', () => {
		const orders = groupByOrder(jobs);

		const names = (tab: QueueTab) => ordersInTab(orders, tab, now).map((order) => order.orderNumber);

		expect(names('all')).toEqual(['ORD-A', 'ORD-B', 'ORD-C', 'ORD-D']);
		expect(names('to_print')).toEqual(['ORD-A']);
		expect(names('done_today')).toEqual(['ORD-A']); // ORD-D was printed yesterday
	});

	it('shows on a card only the jobs that fit the tab, but counts the whole order', () => {
		const [orderA] = ordersInTab(groupByOrder(jobs), 'to_print', now);

		expect(orderA.printJobs.map((job) => job.status)).toEqual(['ready_to_print']); // the printed job is not shown here
		expect(orderA.totalCount).toBe(2);
		expect(orderA.printedCount).toBe(1); // still 1 / 2 printed
	});

	it('shows only the printed jobs under Done today', () => {
		const [orderA] = ordersInTab(groupByOrder(jobs), 'done_today', now);

		expect(orderA.printJobs.map((job) => job.status)).toEqual(['printed']);
	});

	it('shows every job under All', () => {
		const [orderA] = ordersInTab(groupByOrder(jobs), 'all', now);

		expect(orderA.printJobs).toHaveLength(2);
	});
});

describe('the Next up card (#280)', () => {
	it('picks the first job that can be started, so the oldest job goes first', () => {
		const jobs = [
			printJob({ print_job_id: 1, status: 'started' }),
			printJob({ print_job_id: 2, status: 'ready_to_print' }),
			printJob({ print_job_id: 3, status: 'ready_to_print' })
		];

		expect(nextUpJob(jobs)?.print_job_id).toBe(2);
	});

	it('picks a job that is being printed when nothing can be started', () => {
		const jobs = [
			printJob({ print_job_id: 1, status: 'waiting_for_blanks' }),
			printJob({ print_job_id: 2, status: 'started' })
		];

		expect(nextUpJob(jobs)?.print_job_id).toBe(2);
	});

	it('gives nothing when there is nothing to do', () => {
		const jobs = [
			printJob({ status: 'waiting_for_blanks' }),
			printJob({ status: 'machine_breakdown' }),
			printJob({ status: 'printed' })
		];

		expect(nextUpJob(jobs)).toBeNull();
	});
});

describe('the small photo per job (#280)', () => {
	it('loads the photo through the gateway, like the job page does', () => {
		expect(photoAddress(12)).toContain('/printing/api/print-jobs/12/photo');
	});
});

describe('the breakdown banner (#280)', () => {
	it('shows no banner when no job has a breakdown', () => {
		expect(breakdownSummary([printJob({ status: 'started' })])).toBeNull();
	});

	it('counts the stopped jobs and takes the latest repair time', () => {
		const jobs = [
			printJob({ status: 'machine_breakdown', expected_repair_at: '2026-12-11T15:00:00.000Z' }),
			printJob({ status: 'machine_breakdown', expected_repair_at: '2026-12-11T16:30:00.000Z' }),
			printJob({ status: 'started' })
		];

		expect(breakdownSummary(jobs)).toEqual({
			stoppedCount: 2,
			repairAt: new Date('2026-12-11T16:30:00.000Z')
		});
	});

	it('writes the time left until the repair, or how late it is', () => {
		const now = new Date('2026-12-11T14:00:00.000Z');

		expect(formatTimeLeft(new Date('2026-12-11T15:11:00.000Z'), now)).toBe('in 1 h 11 min');
		expect(formatTimeLeft(new Date('2026-12-11T14:05:00.000Z'), now)).toBe('in 5 min');
		expect(formatTimeLeft(new Date('2026-12-11T13:48:00.000Z'), now)).toBe('12 min late');
	});
});

describe('the search box for a print number (#280)', () => {
	it('accepts the print number in different ways', () => {
		expect(toPrintNumber('PRN-000073')).toBe('PRN-000073');
		expect(toPrintNumber(' prn-000073 ')).toBe('PRN-000073'); // small letters and spaces
		expect(toPrintNumber('PRN000073')).toBe('PRN-000073'); // without the dash
		expect(toPrintNumber('73')).toBe('PRN-000073'); // only the number
	});

	it('says when the text is no print number', () => {
		expect(toPrintNumber('')).toBeNull();
		expect(toPrintNumber('ORD-2026-000101')).toBeNull(); // an order number
		expect(toPrintNumber('PRN-1234567')).toBeNull(); // too long
	});

	it('finds the job in the queue, or nothing when it is not there', () => {
		const jobs = [printJob({ print_job_id: 73, print_number: 'PRN-000073' })];

		expect(findByPrintNumber(jobs, '73')?.print_job_id).toBe(73);
		expect(findByPrintNumber(jobs, 'PRN-000099')).toBeNull();
	});
});
