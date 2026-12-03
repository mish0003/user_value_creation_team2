<script lang="ts">
	import { onMount } from 'svelte';
	import { GATEWAY_URL } from '#lib/api.js';
	import {
		loadPrintJobs,
		markPrinted,
		canMarkPrinted,
		startPrinting,
		canStartPrinting,
		type PrintJob,
		type MarkPrintedOutcome
	} from '#lib/printing/printJobs.js';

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

	async function refreshPrintJobs() {
		try {
			printJobs = await loadPrintJobs();
			errorMessage = '';
		} catch (error) {
			// Show a clear message instead of an empty page when the API is not running
			errorMessage = error instanceof Error ? error.message : 'Could not load the print jobs';
		} finally {
			isLoading = false;
		}
	}

	// Runs one button action (start or printed), shows its result and reloads the queue
	async function runAction(printJob: PrintJob, action: (job: PrintJob) => Promise<MarkPrintedOutcome>) {
		busyPrintJobId = printJob.print_job_id;
		outcome = await action(printJob);
		busyPrintJobId = null;
		await refreshPrintJobs();
	}

	// Load the queue when the page opens in the browser
	onMount(refreshPrintJobs);
</script>

<svelte:head>
	<title>Printing – print queue</title>
</svelte:head>

<main>
	<h1>Printing (PRINTZ) – print queue</h1>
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
		<table>
			<thead>
				<tr>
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
						<td>{printJob.print_number}</td>
						<td>{printJob.order_number}</td>
						<td>{printJob.line_number}</td>
						<td>{printJob.sku}</td>
						<td>{printJob.status}</td>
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
							{:else if canMarkPrinted(printJob)}
								<button
									onclick={() => runAction(printJob, markPrinted)}
									disabled={busyPrintJobId === printJob.print_job_id}
								>
									{printJob.status === 'printed' ? 'Retry DHL booking' : 'Printed / ready to ship'}
								</button>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}
</main>

<style>
	main {
		font-family: system-ui, sans-serif;
		max-width: 1100px;
		margin: 2rem auto;
		padding: 0 1rem;
	}

	table {
		width: 100%;
		border-collapse: collapse;
	}

	th,
	td {
		text-align: left;
		padding: 0.5rem;
		border-bottom: 1px solid #ddd;
	}

	.outcome {
		padding: 0.75rem 1rem;
		border-radius: 4px;
	}

	.success {
		background: #e6f4ea;
		color: #1e6b34;
	}

	.warning {
		background: #fff4e5;
		color: #8a5300;
	}

	.error {
		color: #b00020;
	}

	.outcome.error {
		background: #fdecea;
	}
</style>
