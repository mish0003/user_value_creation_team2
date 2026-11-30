<script lang="ts">
	import { onMount } from 'svelte';
	import { GATEWAY_URL } from '#lib/api.js';
	import {
		loadPurchaseOrders,
		totalQuantity,
		todayIsoDate,
		isEtaAllowed,
		canDispatch,
		needsNoticeResend,
		dispatchPurchaseOrder,
		resendDispatchNotice,
		type PurchaseOrder,
		type DispatchOutcome
	} from '#lib/hongkong/purchaseOrders.js';

	let purchaseOrders = $state<PurchaseOrder[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

	// The ETA typed in for each purchase order, by po_number
	let etas = $state<Record<string, string>>({});
	// The result of the last button click, shown above the table
	let outcome = $state<DispatchOutcome | null>(null);
	// The purchase order whose button is being processed, so it cannot be clicked twice
	let busyPoNumber = $state<string | null>(null);

	async function refreshPurchaseOrders() {
		try {
			purchaseOrders = await loadPurchaseOrders();
			errorMessage = '';
		} catch (error) {
			// Show a clear message instead of an empty page when the API is not running
			errorMessage = error instanceof Error ? error.message : 'Could not load the purchase orders';
		} finally {
			isLoading = false;
		}
	}

	// "Dispatch": saves the shipment and tells the control tower, then reloads the list
	async function handleDispatch(purchaseOrder: PurchaseOrder) {
		busyPoNumber = purchaseOrder.po_number;
		outcome = await dispatchPurchaseOrder(purchaseOrder, etas[purchaseOrder.po_number]);
		busyPoNumber = null;
		await refreshPurchaseOrders();
	}

	// "Resend dispatch notice": only shown when the control tower did not receive po_dispatched (E3)
	async function handleResend(purchaseOrder: PurchaseOrder) {
		busyPoNumber = purchaseOrder.po_number;
		outcome = await resendDispatchNotice(purchaseOrder);
		busyPoNumber = null;
		await refreshPurchaseOrders();
	}

	// Load the list when the page opens in the browser
	onMount(refreshPurchaseOrders);
</script>

<svelte:head>
	<title>Hong Kong supplier – purchase orders</title>
</svelte:head>

<main>
	<h1>Hong Kong supplier – purchase orders</h1>
	<p>
		Purchase orders from the Gifts-4-U warehouse, newest first. To dispatch an order, fill in the ETA at the warehouse
		and click Dispatch: the control tower is told right away.
	</p>

	{#if outcome}
		<p class="outcome {outcome.kind}">{outcome.message}</p>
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
					<th>Lines (SKU × quantity)</th>
					<th>Total</th>
					<th>Planned dispatch</th>
					<th>Status</th>
					<th>ASN</th>
					<th>ETA warehouse</th>
					<th></th>
				</tr>
			</thead>
			<tbody>
				{#each purchaseOrders as purchaseOrder (purchaseOrder.po_number)}
					<tr>
						<td>{purchaseOrder.po_number}</td>
						<td>
							{#each purchaseOrder.lines as line (line.line_number)}
								<div>{line.sku} × {line.quantity}</div>
							{/each}
						</td>
						<td>{totalQuantity(purchaseOrder)}</td>
						<td>{purchaseOrder.planned_dispatch_date}</td>
						<td><span class="status {purchaseOrder.status}">{purchaseOrder.status}</span></td>
						<td>{purchaseOrder.asn_number ?? '-'}</td>
						<td>
							{#if canDispatch(purchaseOrder)}
								<input
									type="date"
									min={todayIsoDate()}
									bind:value={etas[purchaseOrder.po_number]}
									aria-label="ETA at the warehouse for {purchaseOrder.po_number}"
								/>
							{:else}
								{purchaseOrder.eta ?? '-'}
							{/if}
						</td>
						<td>
							{#if canDispatch(purchaseOrder)}
								<button
									onclick={() => handleDispatch(purchaseOrder)}
									disabled={busyPoNumber === purchaseOrder.po_number || !isEtaAllowed(etas[purchaseOrder.po_number] ?? '')}
									title="Fill in an ETA that is not before today"
								>
									Dispatch
								</button>
							{:else if needsNoticeResend(purchaseOrder)}
								<button
									class="resend"
									onclick={() => handleResend(purchaseOrder)}
									disabled={busyPoNumber === purchaseOrder.po_number}
								>
									Resend dispatch notice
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
		max-width: 1200px;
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

	.status.dispatched {
		background: #e6f4ea;
		color: #1e6b34;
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

	button.resend {
		background: #fff4e5;
	}
</style>
