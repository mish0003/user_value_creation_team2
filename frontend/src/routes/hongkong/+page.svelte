<script lang="ts">
	import { onMount } from 'svelte';
	import { GATEWAY_URL } from '#lib/api.js';
	import { loadPurchaseOrders, totalQuantity, type PurchaseOrder } from '#lib/hongkong/purchaseOrders.js';

	let purchaseOrders = $state<PurchaseOrder[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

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

	// Load the list when the page opens in the browser
	onMount(refreshPurchaseOrders);
</script>

<svelte:head>
	<title>Hong Kong supplier – purchase orders</title>
</svelte:head>

<main>
	<h1>Hong Kong supplier – purchase orders</h1>
	<p>Purchase orders from the Gifts-4-U warehouse, newest first.</p>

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
					<th>ETA warehouse</th>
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
						<td>{purchaseOrder.eta ?? '-'}</td>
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

	.status.dispatched {
		background: #e6f4ea;
		color: #1e6b34;
	}

	.error {
		color: #b00020;
	}
</style>
