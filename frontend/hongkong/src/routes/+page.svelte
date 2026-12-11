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

	let purchaseOrders = $state<PurchaseOrder[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');
	// A failed reload after the list was loaded once: the list stays and this notice shows (review of #252)
	let refreshNotice = $state('');
	let hasLoaded = false;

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
		const timer = setInterval(refreshPurchaseOrders, REFRESH_INTERVAL_MS);
		return () => clearInterval(timer);
	});
</script>

<svelte:head>
	<title>Hong Kong supplier – purchase orders</title>
</svelte:head>

<main>
	<!-- US-HK-08: the lead time that sets the planned dispatch date of new purchase orders -->
	<nav><a href="/settings">Lead time setting</a></nav>
	<h1>Hong Kong supplier – purchase orders</h1>
	<p>Purchase orders from the Gifts-4-U warehouse, newest first. New orders appear by themselves. Open a PO number for its lines and shipments.</p>

	{#if outcome}
		<p class="outcome {outcome.kind}" role="status">{outcome.message}</p>
	{/if}
	{#if refreshNotice}
		<p class="notice" role="status">{refreshNotice}</p>
	{/if}

	{#if isLoading}
		<p>Loading purchase orders…</p>
	{:else if errorMessage}
		<p class="error">Could not load the purchase orders: {errorMessage}. Is the API gateway running on {GATEWAY_URL}?</p>
	{:else if purchaseOrders.length === 0}
		<p>There are no purchase orders yet.</p>
	{:else}
		<table>
			<thead>
				<tr>
					<th>PO number</th>
					<th>Received</th>
					<th>Lines (SKU × quantity)</th>
					<th>Total</th>
					<th>Planned dispatch</th>
					<th>Status</th>
					<th>ETA warehouse</th>
					<th></th>
				</tr>
			</thead>
			<tbody>
				{#each purchaseOrders as purchaseOrder (purchaseOrder.po_number)}
					<tr>
						<td><a href="/purchase-orders/{purchaseOrder.po_number}">{purchaseOrder.po_number}</a></td>
						<td>{receivedDate(purchaseOrder)}</td>
						<td>
							{#each purchaseOrder.lines as line (line.line_number)}
								<div>{line.sku} × {line.quantity}</div>
							{/each}
						</td>
						<td>{totalQuantity(purchaseOrder)}</td>
						<td>{purchaseOrder.planned_dispatch_date}</td>
						<td><span class="status {purchaseOrder.status}">{statusLabel(purchaseOrder.status)}</span></td>
						<td>{purchaseOrder.eta ?? '-'}</td>
						<td>
							{#if purchaseOrder.status === 'received'}
								<button
									onclick={() => handle(purchaseOrder, dispatchPurchaseOrder)}
									disabled={busyPoNumber !== null}
								>
									{busyPoNumber === purchaseOrder.po_number ? 'Dispatching…' : 'Dispatch'}
								</button>
								<!-- US-HK-11: demo of a dispatch with fewer units than ordered -->
								<a href="/purchase-orders/{purchaseOrder.po_number}/dispatch">Dispatch fewer…</a>
							{:else if purchaseOrder.dispatch_notice_sent === false}
								<button
									onclick={() => handle(purchaseOrder, resendDispatchNotice)}
									disabled={busyPoNumber !== null}
									title="The control tower did not get the dispatch notice yet"
								>
									{busyPoNumber === purchaseOrder.po_number ? 'Sending…' : 'Resend'}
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
		vertical-align: top;
		padding: 0.5rem;
		border-bottom: 1px solid #ddd;
	}

	.status {
		padding: 0.1rem 0.5rem;
		border-radius: 4px;
		background: #eee;
	}

	/* Amber: still to dispatch. Green: dispatched. The label says the same in words. */
	.status.received {
		background: #fff4e5;
		color: #8a4b00;
	}

	.status.dispatched {
		background: #e6f4ea;
		color: #1e6b34;
	}

	.error {
		color: #b00020;
	}

	/* A failed reload: small amber notice above the list that stays on screen (review of #252) */
	.notice {
		padding: 0.25rem 0.5rem;
		border-radius: 4px;
		background: #fff4e5;
		color: #8a4b00;
	}

	.outcome {
		padding: 0.5rem 0.75rem;
		border-radius: 4px;
	}

	.outcome.success {
		background: #e6f4ea;
	}

	.outcome.warning {
		background: #fff4e5;
	}

	.outcome.error {
		background: #fdecea;
		color: #b00020;
	}
</style>
