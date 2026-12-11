<script lang="ts">
	import { onMount } from 'svelte';
	import { GATEWAY_URL } from '#lib/api.js';
	import {
		loadPrintJobs,
		markPrinted,
		canMarkPrinted,
		isWaitingForOtherJobs,
		startPrinting,
		canStartPrinting,
		canBeAffectedByBreakdown,
		canBeRepaired,
		defaultRepairTime,
		reportBreakdown,
		reportRepaired,
		queueCounts,
		QUEUE_REFRESH_MS,
		canAutoRefresh,
		formatUpdateTime,
		type PrintJob,
		type MarkPrintedOutcome
	} from '#lib/printing/printJobs.js';
	import TopBar from '#lib/printing/TopBar.svelte';
	import StatusBadge from '#lib/printing/StatusBadge.svelte';
	import { statusBadge, reprintBadge } from '#lib/printing/statusBadge.js';

	let printJobs = $state<PrintJob[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

	// The result of the last button click, shown above the table
	let outcome = $state<MarkPrintedOutcome | null>(null);
	// The job whose button is being processed, so it cannot be clicked twice
	let busyPrintJobId = $state<number | null>(null);

	// Shows a timestamp like 26-11-2026 09:15 instead of the long ISO text
	function formatDate(isoText: string): string {
		return new Date(isoText).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' });
	}

	// #280: when the list was last loaded, shown in the top bar
	let lastUpdate = $state<Date | null>(null);

	async function refreshPrintJobs() {
		try {
			printJobs = await loadPrintJobs();
			errorMessage = '';
			lastUpdate = new Date();
		} catch (error) {
			// Show a clear message instead of an empty page when the API is not running
			errorMessage = error instanceof Error ? error.message : 'Could not load the print jobs';
		} finally {
			isLoading = false;
		}
	}

	// Runs one button action (start or printed), shows its result and reloads the queue.
	// finally: the button is always freed again, even if something unexpected goes wrong (review of #228).
	async function runAction(printJob: PrintJob, action: (job: PrintJob) => Promise<MarkPrintedOutcome>) {
		busyPrintJobId = printJob.print_job_id;
		try {
			outcome = await action(printJob);
		} finally {
			busyPrintJobId = null;
		}
		await refreshPrintJobs();
	}

	// US-PR-07 / US-PR-08: the ticked jobs, and the expected repair time for a breakdown
	let selectedIds = $state<number[]>([]);
	let repairTime = $state(defaultRepairTime());
	let isReporting = $state(false);

	// Of the ticked jobs: the ones a breakdown can affect, and the broken ones that can be repaired
	let breakdownIds = $derived(
		printJobs.filter((job) => selectedIds.includes(job.print_job_id) && canBeAffectedByBreakdown(job)).map((job) => job.print_job_id)
	);
	let repairIds = $derived(
		printJobs.filter((job) => selectedIds.includes(job.print_job_id) && canBeRepaired(job)).map((job) => job.print_job_id)
	);

	function toggleSelected(printJobId: number) {
		selectedIds = selectedIds.includes(printJobId)
			? selectedIds.filter((id) => id !== printJobId)
			: [...selectedIds, printJobId];
	}

	// Runs the breakdown or the repair, shows its result and reloads the queue.
	// finally: the buttons are always freed again, even if something unexpected goes wrong (review of #228).
	async function runMachineAction(action: () => Promise<MarkPrintedOutcome>) {
		isReporting = true;
		try {
			outcome = await action();
			// After a successful report the ticks are cleared, so the next report starts fresh
			if (outcome.kind !== 'error') {
				selectedIds = [];
			}
		} finally {
			isReporting = false;
		}
		await refreshPrintJobs();
	}

	// #280: true while an automatic reload runs, so two reloads never overlap
	let isAutoRefreshing = false;

	async function autoRefresh() {
		if (isAutoRefreshing || !canAutoRefresh(busyPrintJobId, isReporting)) return;
		isAutoRefreshing = true;
		try {
			await refreshPrintJobs();
		} finally {
			isAutoRefreshing = false;
		}
	}

	// Load the queue when the page opens, then every 15 seconds; the timer stops when the page closes
	onMount(() => {
		void refreshPrintJobs();
		const timer = setInterval(autoRefresh, QUEUE_REFRESH_MS);
		return () => clearInterval(timer);
	});
</script>

<svelte:head>
	<title>Printing – print queue</title>
</svelte:head>

<TopBar
	counts={isLoading || errorMessage ? null : queueCounts(printJobs)}
	subtitle={lastUpdate ? `Print queue · updated ${formatUpdateTime(lastUpdate)}` : 'Print queue'}
/>

<div class="page">
	<h1>Print queue</h1>
	<p>
		All print jobs, oldest first. Start printing when the blanks are ready, and mark a job as printed when the
		product is checked.
	</p>

	{#if outcome}
		<p class="outcome {outcome.kind}">{outcome.message}</p>
	{/if}

	{#if isLoading}
		<p>Loading print jobs…</p>
	{:else if errorMessage}
		<p class="error">Could not load the print jobs: {errorMessage}. Is the API gateway running on {GATEWAY_URL}?</p>
	{:else if printJobs.length === 0}
		<p>There are no print jobs yet.</p>
	{:else}
		<section class="breakdown">
			<h2>Machine breakdown</h2>
			<p>
				Tick print jobs in the "Select" column. Jobs that are not printed yet can get a breakdown; jobs with a
				breakdown can be reported as repaired.
			</p>
			<label>
				Expected repair time
				<input type="datetime-local" bind:value={repairTime} />
			</label>
			<button
				onclick={() => runMachineAction(() => reportBreakdown(breakdownIds, repairTime))}
				disabled={isReporting || breakdownIds.length === 0}
			>
				Report machine breakdown ({breakdownIds.length})
			</button>
			<button
				onclick={() => runMachineAction(() => reportRepaired(repairIds))}
				disabled={isReporting || repairIds.length === 0}
			>
				Machine repaired ({repairIds.length})
			</button>
		</section>

		<table>
			<thead>
				<tr>
					<th>Select</th>
					<th>Print number</th>
					<th>Order number</th>
					<th>Line</th>
					<th>SKU</th>
					<th>Status</th>
					<th>DHL shipment</th>
					<th>Last update</th>
					<th></th>
				</tr>
			</thead>
			<tbody>
				{#each printJobs as printJob (printJob.print_job_id)}
					<tr>
						<td>
							{#if canBeAffectedByBreakdown(printJob) || canBeRepaired(printJob)}
								<input
									type="checkbox"
									aria-label="Select {printJob.print_number}"
									checked={selectedIds.includes(printJob.print_job_id)}
									onchange={() => toggleSelected(printJob.print_job_id)}
								/>
							{/if}
						</td>
						<!-- US-PR-04: open the print job to see the photo and text -->
						<td>
							<a href="/print-jobs/{printJob.print_job_id}">{printJob.print_number}</a>
							<!-- US-PR-11: a reprint for a return; the list already puts these on top -->
							{#if printJob.is_reprint}<StatusBadge badge={reprintBadge(printJob.reprint_number)} />{/if}
						</td>
						<td>{printJob.order_number}</td>
						<td>{printJob.line_number}</td>
						<td>{printJob.sku}</td>
						<td>
							<!-- #280: icon + readable label from the status table -->
							<StatusBadge badge={statusBadge(printJob.status, printJob.status_label)} />
							{#if printJob.status === 'machine_breakdown' && printJob.expected_repair_at}
								<br /><small>repair expected {formatDate(printJob.expected_repair_at)}</small>
							{/if}
						</td>
						<td>{printJob.shipment_id ?? '-'}</td>
						<td>{formatDate(printJob.updated_at)}</td>
						<td>
							{#if canStartPrinting(printJob)}
								<button
									onclick={() => runAction(printJob, startPrinting)}
									disabled={busyPrintJobId === printJob.print_job_id}
								>
									Start printing
								</button>
							{:else if canMarkPrinted(printJob, printJobs)}
								<button
									onclick={() => runAction(printJob, markPrinted)}
									disabled={busyPrintJobId === printJob.print_job_id}
								>
									{printJob.status === 'printed' ? 'Retry DHL booking' : 'Printed / ready to ship'}
								</button>
							{:else if isWaitingForOtherJobs(printJob, printJobs)}
								<!-- US-PR-09: DHL is booked once, when the last job of this order is printed -->
								<span>Waiting for other jobs of this order</span>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}
</div>

<style>
	/* #280: colours and sizes come from app.css */
	table {
		width: 100%;
		border-collapse: collapse;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		overflow: hidden;
	}

	th,
	td {
		text-align: left;
		padding: 10px 14px;
		border-bottom: 1px solid var(--border);
		vertical-align: middle;
	}

	th {
		font-size: 12px;
		font-weight: 600;
		color: var(--muted);
		background: var(--neutral-bg);
	}

	.outcome {
		padding: 12px 16px;
		border-radius: var(--radius-small);
		border: 1px solid transparent;
	}

	.success {
		background: var(--done-bg);
		color: var(--done);
	}

	.warning {
		background: var(--attention-bg);
		color: var(--attention-text);
		border-color: var(--attention-line);
	}

	.error {
		color: var(--danger-text);
	}

	.outcome.error {
		background: var(--danger-bg);
		border-color: var(--danger-line);
	}

	/* Stays until the breakdown banner replaces it (later in #280) */
	.breakdown {
		margin: 16px 0;
		padding: 12px 16px;
		border: 1px solid var(--attention-line);
		border-radius: var(--radius-small);
		background: var(--attention-bg);
	}

	.breakdown h2 {
		margin: 0 0 4px;
	}

	.breakdown label {
		margin-right: 16px;
	}
</style>
