<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import {
		loadPurchaseOrder,
		totalQuantity,
		statusLabel,
		shipmentStatusLabel,
		formatTimestamp,
		REFRESH_INTERVAL_MS,
		applyLoad,
		type PurchaseOrderDetail
	} from '#lib/hongkong/purchaseOrders.js';

	// The po_number from the address, e.g. /purchase-orders/PO-2026-000045
	const poNumber = $derived(page.params.poNumber ?? '');

	let purchaseOrder = $state<PurchaseOrderDetail | null>(null);
	let isLoading = $state(true);
	let errorMessage = $state('');
	// A failed reload after the purchase order was loaded: the page keeps it and shows this notice
	let refreshNotice = $state('');

	async function refreshPurchaseOrder() {
		const result = await loadPurchaseOrder(poNumber);
		const next = applyLoad(purchaseOrder, result.kind === 'found' ? { kind: 'found', data: result.purchaseOrder } : result);
		purchaseOrder = next.data;
		errorMessage = next.errorMessage;
		refreshNotice = next.refreshNotice;
		isLoading = false;
	}

	// Load when the page opens, then every few seconds like the list, so a dispatch or customs hold shows up by itself
	onMount(() => {
		void refreshPurchaseOrder();
		const timer = setInterval(refreshPurchaseOrder, REFRESH_INTERVAL_MS);
		return () => clearInterval(timer);
	});
</script>

<svelte:head>
	<title>{poNumber} – Hong Kong supplier</title>
</svelte:head>

<div class="page">
	<p><a href="/">← All purchase orders</a></p>
	<h1>Purchase order {poNumber}</h1>

	{#if isLoading}
		<p>Loading purchase order…</p>
	{:else if errorMessage}
		<p class="error" role="alert">Could not load the purchase order: {errorMessage}</p>
	{:else if purchaseOrder}
		{#if refreshNotice}
			<p class="notice" role="status">{refreshNotice}</p>
		{/if}
		<p><span class="status {purchaseOrder.status}">{statusLabel(purchaseOrder.status)}</span></p>

		<dl>
			<dt>Received</dt>
			<dd>{formatTimestamp(purchaseOrder.received_at)}</dd>
			<dt>Planned dispatch</dt>
			<dd>{purchaseOrder.planned_dispatch_date}</dd>
			<dt>ETA warehouse</dt>
			<dd>{purchaseOrder.eta ?? '-'}</dd>
			<dt>Last change</dt>
			<dd>{formatTimestamp(purchaseOrder.updated_at)}</dd>
		</dl>

		<h2>Lines</h2>
		<table>
			<thead>
				<tr>
					<th>Line</th>
					<th>SKU</th>
					<th class="number">Quantity</th>
				</tr>
			</thead>
			<tbody>
				{#each purchaseOrder.lines as line (line.line_number)}
					<tr>
						<td>{line.line_number}</td>
						<td>{line.sku}</td>
						<td class="number">{line.quantity}</td>
					</tr>
				{/each}
			</tbody>
			<tfoot>
				<tr>
					<th colspan="2">Total</th>
					<th class="number">{totalQuantity(purchaseOrder)}</th>
				</tr>
			</tfoot>
		</table>

		<h2>Shipments</h2>
		{#if purchaseOrder.shipments.length === 0}
			<p>Not dispatched yet. Planned dispatch: {purchaseOrder.planned_dispatch_date}.</p>
		{:else}
			{#each purchaseOrder.shipments as shipment (shipment.asn_number)}
				<section class="shipment" aria-label="Shipment {shipment.asn_number}">
					<h3>
						{shipment.asn_number}
						<span class="status {shipment.status}">{shipmentStatusLabel(shipment.status)}</span>
					</h3>
					<dl>
						<dt>Dispatched</dt>
						<dd>{formatTimestamp(shipment.dispatched_at)}</dd>
						<dt>ETA warehouse</dt>
						<dd>{shipment.eta}</dd>
						<dt>Control tower told</dt>
						<dd>{shipment.dispatch_notice_sent ? 'Yes' : 'No – use Resend on the purchase order list'}</dd>
						{#if shipment.status === 'in_customs'}
							<dt>Customs location</dt>
							<dd>{shipment.customs_location ?? '-'}</dd>
							<dt>Expected release</dt>
							<dd>{shipment.expected_release_date ?? '-'}</dd>
						{/if}
						<dt>Contents</dt>
						<dd>
							{#each shipment.lines as line (line.line_number)}
								<div>{line.sku} × {line.quantity}</div>
							{/each}
						</dd>
					</dl>
				</section>
			{/each}
		{/if}
	{/if}
</div>

<style>
	.page {
		font-family: system-ui, sans-serif;
		max-width: 1100px;
		margin: 2rem auto;
		padding: 0 1rem;
	}

	dl {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 0.25rem 1.5rem;
	}

	dt {
		font-weight: 600;
	}

	dd {
		margin: 0;
	}

	table {
		border-collapse: collapse;
		min-width: 24rem;
	}

	th,
	td {
		text-align: left;
		padding: 0.5rem;
		border-bottom: 1px solid #ddd;
	}

	.number {
		text-align: right;
	}

	.shipment {
		border: 1px solid #ddd;
		border-radius: 4px;
		padding: 0 1rem;
		margin-bottom: 1rem;
	}

	.status {
		padding: 0.1rem 0.5rem;
		border-radius: 4px;
		background: #eee;
		font-size: 1rem;
		font-weight: normal;
	}

	/* Same colours as the list: amber still to dispatch, green dispatched. Red: held in customs. */
	.status.received {
		background: #fff4e5;
		color: #8a4b00;
	}

	.status.dispatched {
		background: #e6f4ea;
		color: #1e6b34;
	}

	.status.in_transit {
		background: #e8f0fe;
		color: #1a4d8f;
	}

	.status.in_customs {
		background: #fdecea;
		color: #b00020;
	}

	.error {
		color: #b00020;
	}

	/* A failed reload: small amber notice above the data that stays on screen */
	.notice {
		padding: 0.25rem 0.5rem;
		border-radius: 4px;
		background: #fff4e5;
		color: #8a4b00;
	}
</style>
