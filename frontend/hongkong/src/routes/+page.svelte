<script lang="ts">
	import { onMount } from 'svelte';
	import { GATEWAY_URL } from '#lib/api.js';
	import {
		loadPurchaseOrders,
		totalQuantity,
		statusLabel,
		receivedDate,
		REFRESH_INTERVAL_MS,
		dispatchPurchaseOrder,
		resendDispatchNotice,
		applyLoad,
		type LoadOutcome,
		type PurchaseOrder,
		type DispatchOutcome
	} from '#lib/hongkong/purchaseOrders.js';
	import { loadLeadTime } from '#lib/hongkong/settings.js';
	import { summarizePurchaseOrders, countLabel } from '#lib/hongkong/overview.js';
	import { blankForSku } from '#lib/hongkong/blanks.js';
	import HongKongFlag from '#lib/hongkong/HongKongFlag.svelte';

	let purchaseOrders = $state<PurchaseOrder[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');
	// A failed reload after the list was loaded once: the list stays and this notice shows (review of #252)
	let refreshNotice = $state('');
	let hasLoaded = $state(false);

	// The numbers in the red band at the top
	let summary = $derived(summarizePurchaseOrders(purchaseOrders));
	// The lead time from the settings page (US-HK-08); null when it could not be loaded
	let leadTimeDays = $state<number | null>(null);

	async function refreshPurchaseOrders() {
		let result: LoadOutcome<PurchaseOrder[]>;
		try {
			result = { kind: 'found', data: await loadPurchaseOrders() };
		} catch (error) {
			// Show a clear message instead of an empty page when the API is not running
			result = { kind: 'error', message: error instanceof Error ? error.message : 'Could not load the purchase orders' };
		}
		const next = applyLoad(hasLoaded ? purchaseOrders : null, result);
		purchaseOrders = next.data ?? [];
		errorMessage = next.errorMessage;
		refreshNotice = next.refreshNotice;
		hasLoaded = hasLoaded || result.kind === 'found';
		isLoading = false;
	}

	// The result of the last button click, shown above the table
	let outcome = $state<DispatchOutcome | null>(null);
	// The purchase order whose button is being processed, so it cannot be clicked twice
	let busyPoNumber = $state<string | null>(null);

	// Dispatch or Resend, then reload the list
	async function handle(purchaseOrder: PurchaseOrder, action: typeof dispatchPurchaseOrder) {
		busyPoNumber = purchaseOrder.po_number;
		outcome = await action(purchaseOrder);
		busyPoNumber = null;
		await refreshPurchaseOrders();
	}

	// Load the list when the page opens, then every few seconds, so new purchase orders from the warehouse appear by themselves
	onMount(() => {
		void refreshPurchaseOrders();
		void loadLeadTime().then((result) => {
			if (result.kind === 'found') leadTimeDays = result.setting.lead_time_days;
		});
		const timer = setInterval(refreshPurchaseOrders, REFRESH_INTERVAL_MS);
		return () => clearInterval(timer);
	});
</script>

<svelte:head>
	<title>Hong Kong supplier – purchase orders</title>
</svelte:head>

<div class="page">
	<section class="hero" aria-labelledby="page-heading">
		<HongKongFlag flowerOnly class="hero-flower" />
		<div class="hero-text">
			<p class="eyebrow">Gifts-4-U warehouse</p>
			<h1 id="page-heading">Purchase orders</h1>
			<p>
				Purchase orders from the Gifts-4-U warehouse, newest first. New orders appear by themselves. Open a PO number for
				its lines and shipments.
			</p>
		</div>
		{#if hasLoaded}
			<dl class="stats">
				<div>
					<dt>To dispatch</dt>
					<dd>
						<strong>{summary.toDispatch}</strong>
						<span>{countLabel(summary.toDispatchUnits, 'unit')}</span>
					</dd>
				</div>
				<div>
					<dt>Dispatched</dt>
					<dd>
						<strong>{summary.dispatched}</strong>
						<span>{countLabel(summary.dispatched, 'purchase order')}</span>
					</dd>
				</div>
				<div>
					<dt>Lead time</dt>
					<dd>
						<strong>{leadTimeDays ?? '–'}</strong>
						<span>{leadTimeDays === null ? 'could not be loaded' : `${leadTimeDays === 1 ? 'day' : 'days'} to planned dispatch`}</span>
					</dd>
				</div>
			</dl>
		{/if}
	</section>

	{#if outcome}
		<p class="outcome {outcome.kind}" role="status">{outcome.message}</p>
	{/if}
	{#if refreshNotice}
		<p class="notice" role="status">{refreshNotice}</p>
	{/if}

	<section class="orders" aria-labelledby="orders-heading">
		<div class="section-head">
			<h2 id="orders-heading">All purchase orders</h2>
			<p>The planned dispatch date is the day the order arrived plus the lead time.</p>
		</div>

		{#if isLoading}
			<p class="empty">Loading purchase orders…</p>
		{:else if errorMessage}
			<p class="error">Could not load the purchase orders: {errorMessage}. Is the API gateway running on {GATEWAY_URL}?</p>
		{:else if purchaseOrders.length === 0}
			<p class="empty">There are no purchase orders yet.</p>
		{:else}
			<div class="table-scroll">
				<table>
					<thead>
						<tr>
							<th scope="col">PO number</th>
							<th scope="col">Received</th>
							<th scope="col">Lines (SKU × quantity)</th>
							<th scope="col" class="number">Total</th>
							<th scope="col">Planned dispatch</th>
							<th scope="col">Status</th>
							<th scope="col">ETA warehouse</th>
							<th scope="col"><span class="visually-hidden">Actions</span></th>
						</tr>
					</thead>
					<tbody>
						{#each purchaseOrders as purchaseOrder (purchaseOrder.po_number)}
							<tr>
								<th scope="row">
									<a class="po-number" href="/purchase-orders/{purchaseOrder.po_number}">{purchaseOrder.po_number}</a>
								</th>
								<td class="date">{receivedDate(purchaseOrder)}</td>
								<td>
									<ul class="lines">
										{#each purchaseOrder.lines as line (line.line_number)}
											{@const blank = blankForSku(line.sku)}
											<li>
												{#if blank}<img src={blank.image} alt="" width="40" height="30" />{/if}
												<span class="line-text">
													<span><code>{line.sku}</code> × {line.quantity}</span>
													{#if blank}<span class="line-name">{blank.name}</span>{/if}
												</span>
											</li>
										{/each}
									</ul>
								</td>
								<td class="number total">{totalQuantity(purchaseOrder)}</td>
								<td class="date">{purchaseOrder.planned_dispatch_date}</td>
								<td><span class="status {purchaseOrder.status}">{statusLabel(purchaseOrder.status)}</span></td>
								<td class="date">{purchaseOrder.eta ?? '–'}</td>
								<td>
									<div class="actions">
										{#if purchaseOrder.status === 'received'}
											<button
												onclick={() => handle(purchaseOrder, dispatchPurchaseOrder)}
												disabled={busyPoNumber !== null}
											>
												{busyPoNumber === purchaseOrder.po_number ? 'Dispatching…' : 'Dispatch'}
											</button>
											<!-- US-HK-11: demo of a dispatch with fewer units than ordered -->
											<a class="hk-button secondary" href="/purchase-orders/{purchaseOrder.po_number}/dispatch">Dispatch fewer…</a>
										{:else if purchaseOrder.dispatch_notice_sent === false}
											<button
												onclick={() => handle(purchaseOrder, resendDispatchNotice)}
												disabled={busyPoNumber !== null}
												title="The control tower did not get the dispatch notice yet"
											>
												{busyPoNumber === purchaseOrder.po_number ? 'Sending…' : 'Resend'}
											</button>
										{/if}
									</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>
</div>

<style>
	/* The red band at the top: page title, a faint bauhinia, and the numbers that matter today */
	.hero {
		position: relative;
		display: grid;
		grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
		gap: 1.5rem 2.5rem;
		align-items: center;
		overflow: hidden;
		padding: 1.9rem 2.1rem;
		border-radius: 14px;
		background: linear-gradient(115deg, #9e0b24 0%, #c8102e 70%);
		color: #fff;
		box-shadow: var(--hk-shadow);
	}

	.hero :global(.hero-flower) {
		position: absolute;
		top: -70px;
		right: -60px;
		width: 340px;
		height: 340px;
		opacity: 0.1;
		pointer-events: none;
	}

	.hero-text {
		position: relative;
	}

	.hero-text p {
		max-width: 46ch;
		margin: 0;
		color: #fff2f0;
	}

	.hero .eyebrow {
		margin-bottom: 0.35rem;
		color: #ffe4a3;
		font-size: 12.5px;
		font-weight: 700;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}

	.stats {
		position: relative;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.75rem;
		margin: 0;
	}

	.stats div {
		padding: 0.9rem 1rem;
		border-radius: 10px;
		background: #fff;
		color: var(--hk-ink);
		box-shadow: 0 2px 10px rgb(0 0 0 / 0.12);
	}

	.stats dt {
		color: var(--hk-muted);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.stats dd {
		display: grid;
		margin: 0.15rem 0 0;
	}

	.stats strong {
		color: var(--hk-red);
		font-size: 30px;
		line-height: 1.15;
		font-variant-numeric: tabular-nums;
	}

	.stats dd span {
		color: var(--hk-muted);
		font-size: 13px;
	}

	.outcome,
	.notice {
		margin: 1.25rem 0 0;
	}

	.section-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.25rem 1.5rem;
		margin: 2rem 0 0.85rem;
	}

	.section-head h2 {
		margin: 0;
	}

	.section-head p {
		margin: 0;
		color: var(--hk-muted);
		font-size: 14px;
	}

	.table-scroll {
		overflow-x: auto;
		border-radius: var(--hk-radius);
	}

	table {
		width: 100%;
	}

	th {
		text-align: left;
	}

	tbody th {
		font-weight: 400;
	}

	.number {
		text-align: right;
	}

	.date {
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}

	.total {
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.po-number {
		font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
		font-size: 13px;
		font-weight: 700;
		white-space: nowrap;
	}

	.lines {
		display: grid;
		gap: 0.5rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.lines li {
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}

	.lines img {
		flex: none;
		width: 40px;
		height: 30px;
		object-fit: cover;
		border: 1px solid var(--hk-line);
		border-radius: 5px;
	}

	.line-text {
		display: grid;
		line-height: 1.3;
	}

	.line-text > span:first-child {
		white-space: nowrap;
	}

	code {
		font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
		font-size: 12.5px;
		font-weight: 600;
	}

	.line-name {
		color: var(--hk-muted);
		font-size: 12.5px;
	}

	/* Dispatch and Dispatch fewer… stacked, the same width */
	.actions {
		display: grid;
		gap: 0.4rem;
		justify-content: end;
		grid-template-columns: minmax(8.5rem, max-content);
	}

	/* Amber: still to dispatch. Green: dispatched. The label says the same in words. */
	.status {
		background: #f1ece6;
		color: var(--hk-ink);
	}

	.status.received,
	.status.partially_dispatched {
		background: #fff1d6;
		color: #7a4500;
	}

	.status.dispatched {
		background: #e3f3e7;
		color: #1b5e30;
	}

	.empty {
		padding: 1.25rem;
		border: 1px dashed var(--hk-line);
		border-radius: var(--hk-radius);
		background: #fff;
		color: var(--hk-muted);
	}

	.error {
		color: #b00020;
	}

	/* A failed reload: small amber notice above the list that stays on screen (review of #252) */
	.notice {
		background: #fff1d6;
		color: #7a4500;
	}

	.outcome.success {
		background: #e3f3e7;
		color: #1b5e30;
	}

	.outcome.warning {
		background: #fff1d6;
		color: #7a4500;
	}

	.outcome.error {
		background: #fdecef;
		color: #b00020;
	}

	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}

	@media (max-width: 860px) {
		.hero {
			grid-template-columns: 1fr;
			padding: 1.5rem;
		}
	}

	@media (max-width: 520px) {
		.stats {
			grid-template-columns: 1fr;
		}
	}
</style>
