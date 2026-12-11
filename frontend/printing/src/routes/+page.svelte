<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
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
		groupByOrder,
		QUEUE_TABS,
		countInTab,
		ordersInTab,
		nextUpJob,
		photoAddress,
		breakdownSummary,
		formatTimeLeft,
		findByPrintNumber,
		type QueueTab,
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

	// The result of the last button click, shown above the queue
	let outcome = $state<MarkPrintedOutcome | null>(null);
	// The job whose button is being processed, so it cannot be clicked twice
	let busyPrintJobId = $state<number | null>(null);

	// Shows a timestamp like 26-11-2026 09:15 instead of the long ISO text
	function formatDate(isoText: string): string {
		return new Date(isoText).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' });
	}

	// #280: the job for the "Next up" card; it updates by itself after every reload
	let nextJob = $derived(nextUpJob(printJobs));

	// #280: photos that could not be loaded (e.g. the web shop is down); they get a grey tile instead
	let brokenPhotoIds = $state<number[]>([]);

	function markPhotoBroken(printJobId: number) {
		if (!brokenPhotoIds.includes(printJobId)) {
			brokenPhotoIds = [...brokenPhotoIds, printJobId];
		}
	}

	// #280: the search box; a hand scanner types the print number from the ticket and presses Enter
	let searchText = $state('');
	let searchMessage = $state('');

	function openSearchedJob(event: SubmitEvent) {
		event.preventDefault(); // stay in the app instead of reloading the page
		const printJob = findByPrintNumber(printJobs, searchText);
		if (printJob) {
			goto(`/print-jobs/${printJob.print_job_id}`);
		} else {
			searchMessage = `No print job ${searchText.trim()} in the queue.`;
		}
	}

	// #280: the chosen tab above the order cards
	let activeTab = $state<QueueTab>('all');

	// #280: the breakdown banner, and a clock so its countdown moves on between reloads
	let breakdown = $derived(breakdownSummary(printJobs));
	let now = $state(new Date());

	// Only the time, e.g. 19:43, for the repair time in the banner
	function formatClock(date: Date): string {
		return date.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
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
		const clock = setInterval(() => (now = new Date()), 30_000);
		return () => {
			clearInterval(timer);
			clearInterval(clock);
		};
	});
</script>

<!-- #280: a small photo, an "Aa" tile when the customer sent only text, or "No photo" when it cannot load -->
{#snippet photoTile(printJob: PrintJob, size: 'small' | 'big')}
	{#if !printJob.has_photo}
		<span class="thumb text-only {size}" title="Only text, no photo">Aa</span>
	{:else if brokenPhotoIds.includes(printJob.print_job_id)}
		<span class="thumb text-only {size}" title="The photo could not be loaded">No photo</span>
	{:else}
		<img
			class="thumb {size}"
			src={photoAddress(printJob.print_job_id)}
			alt="Customer photo for {printJob.print_number}"
			loading="lazy"
			onerror={() => markPhotoBroken(printJob.print_job_id)}
		/>
	{/if}
{/snippet}

<svelte:head>
	<title>Printing – print queue</title>
</svelte:head>

<TopBar
	counts={isLoading || errorMessage ? null : queueCounts(printJobs)}
	subtitle={lastUpdate ? `Print queue · updated ${formatUpdateTime(lastUpdate)}` : 'Print queue'}
/>

<div class="page">
	<!-- #280: red banner, only during a breakdown, so a problem cannot be missed -->
	{#if breakdown}
		<section class="banner" aria-labelledby="banner-title">
			<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3L2 20h20L12 3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" /><path d="M12 10v4M12 17v.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
			<div>
				<h2 id="banner-title">Machine breakdown: {breakdown.stoppedCount} print job(s) stopped</h2>
				<p>
					{#if breakdown.repairAt}
						Repair expected at {formatClock(breakdown.repairAt)} ({formatTimeLeft(breakdown.repairAt, now)}).
					{:else}
						No repair time known yet.
					{/if}
					Tick the jobs below and press "Machine repaired" when the machine works again.
				</p>
			</div>
		</section>
	{/if}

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
		<!-- #280: "Next up" - one job and one big button, so the operator never has to search what to do next -->
		<section class="next-up" aria-labelledby="next-up-title">
			{#if nextJob}{@render photoTile(nextJob, 'big')}{/if}
			<div class="next-up-text">
				<h2 id="next-up-title" class="eyebrow">Next up</h2>
				{#if nextJob}
					<p class="what">
						<a class="mono" href="/print-jobs/{nextJob.print_job_id}">{nextJob.print_number}</a>
						{#if nextJob.is_reprint}<StatusBadge badge={reprintBadge(nextJob.reprint_number)} />{/if}
						<StatusBadge badge={statusBadge(nextJob.status, nextJob.status_label)} />
					</p>
					<p class="detail">
						Order <span class="mono">{nextJob.order_number}</span> · line {nextJob.line_number} ·
						<span class="mono">{nextJob.sku}</span>
					</p>
				{:else}
					<p class="what">Nothing to print right now</p>
					<p class="detail">New jobs show up here by themselves when the blanks are ready.</p>
				{/if}
			</div>
			{#if nextJob}
				<button
					class="primary big"
					onclick={() => runAction(nextJob, canStartPrinting(nextJob) ? startPrinting : markPrinted)}
					disabled={busyPrintJobId === nextJob.print_job_id}
				>
					{canStartPrinting(nextJob) ? 'Start printing' : 'Printed / ready to ship'}
				</button>
			{/if}
		</section>

		<!-- US-PR-07 / US-PR-08: report a breakdown or a repair for the ticked jobs (#280: a slim bar instead of a big panel) -->
		<section class="machine-bar" aria-label="Machine breakdown">
			<span class="muted">Tick jobs in the cards, then:</span>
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

		<!-- #280: tabs to show only one part of the queue; aria-pressed tells a screen reader which one is on -->
		<div class="queue-tools">
			<div class="tabs">
				{#each QUEUE_TABS as tab (tab.id)}
					<button class="tab" aria-pressed={activeTab === tab.id} onclick={() => (activeTab = tab.id)}>
						{tab.label}
						<span class="tab-count">{countInTab(printJobs, tab.id)}</span>
					</button>
				{/each}
			</div>
			<!-- #280: type or scan a print number, then Enter opens the job -->
			<form class="search" role="search" onsubmit={openSearchedJob}>
				<label for="search-print-number">Print number</label>
				<input
					id="search-print-number"
					placeholder="PRN-000073"
					autocomplete="off"
					bind:value={searchText}
					oninput={() => (searchMessage = '')}
				/>
				<button type="submit" disabled={searchText.trim() === ''}>Open</button>
			</form>
		</div>
		{#if searchMessage}<p class="search-message" role="status">{searchMessage}</p>{/if}

		<!-- #280: one card per order, so the operator sees at once how far each order is -->
		{#each ordersInTab(groupByOrder(printJobs), activeTab) as order (order.orderNumber)}
			<article
				class="order"
				class:is-problem={order.hasProblem}
				class:is-reprint={order.hasReprint && !order.hasProblem}
				class:is-done={order.isAllPrinted}
			>
				<header>
					<div>
						<span class="mono order-number">{order.orderNumber}</span>
						{#if order.shipmentId}<span class="shipment">DHL shipment {order.shipmentId}</span>{/if}
					</div>
					<div class="progress">
						{#if order.isAllPrinted}
							<span class="all-printed">
								<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
								All printed
							</span>
						{:else}
							<span>{order.printedCount} / {order.totalCount} printed</span>
						{/if}
						<!-- the bar is only decoration: the text above already says the same -->
						<span class="bar" aria-hidden="true">
							<span style="width: {(order.printedCount / order.totalCount) * 100}%"></span>
						</span>
					</div>
				</header>

				{#each order.printJobs as printJob (printJob.print_job_id)}
					<div class="job">
						<span>
							{#if canBeAffectedByBreakdown(printJob) || canBeRepaired(printJob)}
								<input
									type="checkbox"
									aria-label="Select {printJob.print_number}"
									checked={selectedIds.includes(printJob.print_job_id)}
									onchange={() => toggleSelected(printJob.print_job_id)}
								/>
							{/if}
						</span>
						{@render photoTile(printJob, 'small')}
						<!-- US-PR-04: open the print job to see the photo and text -->
						<a class="mono print-number" href="/print-jobs/{printJob.print_job_id}">{printJob.print_number}</a>
						<span class="muted">Line {printJob.line_number}</span>
						<span class="mono">{printJob.sku}</span>
						<span class="status">
							<!-- US-PR-11: a reprint for a return; the list already puts these on top -->
							{#if printJob.is_reprint}<StatusBadge badge={reprintBadge(printJob.reprint_number)} />{/if}
							<!-- #280: icon + readable label from the status table -->
							<StatusBadge badge={statusBadge(printJob.status, printJob.status_label)} />
							{#if printJob.status === 'machine_breakdown' && printJob.expected_repair_at}
								<small>repair expected {formatDate(printJob.expected_repair_at)}</small>
							{/if}
						</span>
						<span class="muted">{formatDate(printJob.updated_at)}</span>
						<span class="action">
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
								<span class="muted">Waiting for other jobs of this order</span>
							{/if}
						</span>
					</div>
				{/each}
			</article>
		{:else}
			<p class="muted">No print jobs in this tab.</p>
		{/each}
	{/if}
</div>

<style>
	/* #280: colours and sizes come from app.css */
	/* #280: the photo tiles; object-fit crops the photo instead of stretching it */
	.thumb {
		display: block;
		border: 1px solid var(--border);
		border-radius: 6px;
		object-fit: cover;
	}

	.thumb.small {
		width: 64px;
		height: 48px;
	}

	.thumb.big {
		width: 112px;
		height: 84px;
		border-radius: var(--radius-small);
	}

	.thumb.text-only {
		display: grid;
		place-items: center;
		background: var(--neutral-bg);
		color: var(--muted);
		font-size: 12px;
		font-weight: 700;
		text-align: center;
	}

	/* #280: the Next up card; the amber edge draws the eye to it */
	.next-up {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 20px;
		background: var(--surface);
		border: 1px solid var(--border);
		border-left: 6px solid var(--attention);
		border-radius: var(--radius);
		padding: 16px 20px;
		margin-bottom: 16px;
	}

	.next-up-text {
		flex: 1;
	}

	.next-up .eyebrow {
		margin: 0;
		font-size: 12px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--muted);
	}

	.next-up .what {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		margin: 4px 0;
		font-size: 20px;
		font-weight: 800;
	}

	.next-up .detail {
		margin: 0;
		color: var(--muted);
	}

	button.big {
		font-size: 17px;
		padding: 14px 26px;
	}

	/* #280: the tabs; the chosen one is dark, like the main buttons */
	/* the tabs on the left, the search box on the right */
	.queue-tools {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		margin-bottom: 14px;
	}

	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.search {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.search label {
		font-weight: 600;
	}

	.search input {
		width: 180px;
		font-family: var(--mono);
	}

	.search-message {
		margin: -6px 0 14px;
		color: var(--danger-text);
	}

	.tab {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		border: 1px solid var(--border);
		background: var(--surface);
		color: var(--text);
	}

	.tab[aria-pressed='true'] {
		background: var(--ink);
		border-color: var(--ink);
		color: var(--surface);
	}

	.tab-count {
		min-width: 22px;
		padding: 1px 7px;
		border-radius: 99px;
		background: var(--neutral-bg);
		color: var(--neutral-text);
		font-size: 13px;
		font-variant-numeric: tabular-nums;
	}

	/* #280: one card per order. The left edge only gets a colour when something needs attention (ISA-101) */
	.order {
		background: var(--surface);
		border: 1px solid var(--border);
		border-left: 6px solid var(--neutral-line);
		border-radius: var(--radius);
		margin-bottom: 14px;
		overflow: hidden;
	}

	.order.is-problem {
		border-left-color: var(--danger);
	}

	.order.is-reprint {
		border-left-color: var(--attention);
	}

	.order > header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 12px 18px;
		border-bottom: 1px solid var(--border);
	}

	.order-number {
		font-weight: 700;
		font-size: 16px;
	}

	.shipment,
	.muted {
		color: var(--muted);
	}

	.shipment {
		margin-left: 12px;
	}

	.progress {
		display: flex;
		align-items: center;
		gap: 10px;
		color: var(--muted);
		font-size: 13px;
		font-variant-numeric: tabular-nums;
	}

	.bar {
		width: 120px;
		height: 8px;
		border-radius: 99px;
		background: var(--neutral-line);
		overflow: hidden;
	}

	.bar span {
		display: block;
		height: 100%;
		background: var(--ink);
	}

	.all-printed {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--done);
		font-weight: 700;
	}

	.all-printed svg {
		width: 16px;
		height: 16px;
	}

	/* The same columns in every card, so the jobs line up from card to card */
	.job {
		display: grid;
		grid-template-columns: 24px 64px 120px 60px 110px 1fr 140px 230px;
		align-items: center;
		gap: 12px;
		padding: 10px 18px;
		border-top: 1px solid var(--neutral-bg);
	}

	.job:first-of-type {
		border-top: 0;
	}

	.print-number {
		font-weight: 700;
	}

	.status {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	.status small {
		color: var(--muted);
	}

	.action {
		text-align: right;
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

	/* #280: the red banner during a breakdown */
	.banner {
		display: flex;
		gap: 14px;
		align-items: flex-start;
		margin-bottom: 16px;
		padding: 14px 18px;
		border: 1px solid var(--danger-line);
		border-left: 6px solid var(--danger);
		border-radius: var(--radius);
		background: var(--danger-bg);
		color: var(--danger-text);
	}

	.banner svg {
		width: 26px;
		height: 26px;
		flex-shrink: 0;
	}

	.banner h2 {
		margin: 0 0 2px;
		font-size: 17px;
	}

	.banner p {
		margin: 0;
	}

	/* #280: the slim grey bar for reporting a breakdown or a repair */
	.machine-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
		margin: 0 0 16px;
		padding: 10px 16px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--neutral-bg);
	}

	.machine-bar label {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
</style>
