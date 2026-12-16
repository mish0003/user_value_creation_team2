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
	import {
		placeCustomsHold,
		releaseFromCustoms,
		canPlaceHold,
		canRelease,
		todayUtc,
		type CustomsOutcome
	} from '#lib/hongkong/customs.js';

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

	// The customs hold form (US-HK-09). Kept apart from purchaseOrder, so the refresh does not clear what is typed.
	let customsLocation = $state('');
	let expectedReleaseDate = $state('');
	// The result of the last Place on hold or Release, and whether one is being sent, so it cannot be clicked twice
	let customsOutcome = $state<CustomsOutcome | null>(null);
	let isSendingCustoms = $state(false);

	async function handleCustoms(send: () => Promise<CustomsOutcome>) {
		isSendingCustoms = true;
		customsOutcome = await send();
		if (customsOutcome.purchaseOrder) {
			// Saved: show the shipment as it is now and empty the form
			purchaseOrder = customsOutcome.purchaseOrder;
			customsLocation = '';
			expectedReleaseDate = '';
		}
		isSendingCustoms = false;
	}

	function placeHold(event: SubmitEvent) {
		event.preventDefault();
		void handleCustoms(() =>
			placeCustomsHold(poNumber, { customs_location: customsLocation.trim(), expected_release_date: expectedReleaseDate })
		);
	}

	function release() {
		void handleCustoms(() => releaseFromCustoms(poNumber));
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
		{#if customsOutcome}
			<p class="outcome {customsOutcome.kind}" role="status">{customsOutcome.message}</p>
		{/if}
		{#if purchaseOrder.shipments.length === 0}
			<p>Not dispatched yet. Planned dispatch: {purchaseOrder.planned_dispatch_date}.</p>
		{:else}
			{#each purchaseOrder.shipments as shipment, index (shipment.asn_number)}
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
						<dt>Control tower told of dispatch</dt>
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

					<!-- Demo of a customs hold (US-HK-09) and its release (US-HK-10); the control tower shows an alert for the held shipment -->
					{#if canPlaceHold(shipment, index)}
						<form class="customs" onsubmit={placeHold}>
							<h4>Customs holds this shipment?</h4>
							<label>
								Customs location
								<input bind:value={customsLocation} required maxlength="100" placeholder="Port of Rotterdam" />
							</label>
							<label>
								Expected release
								<input type="date" bind:value={expectedReleaseDate} required min={todayUtc()} />
							</label>
							<button type="submit" disabled={isSendingCustoms}>
								{isSendingCustoms ? 'Sending…' : 'Place on customs hold'}
							</button>
						</form>
					{:else if canRelease(shipment, index)}
						<p class="customs">
							<button onclick={release} disabled={isSendingCustoms}>
								{isSendingCustoms ? 'Sending…' : 'Release from customs'}
							</button>
						</p>
					{/if}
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

	.customs {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: 0.5rem 1rem;
		margin: 1rem 0;
	}

	.customs h4 {
		width: 100%;
		margin: 0;
	}

	.customs label {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	/* Result of Place on hold or Release: green saved and sent, amber saved but the control tower was down, red not saved */
	.outcome {
		padding: 0.5rem 0.75rem;
		border-radius: 4px;
	}

	.outcome.success {
		background: #e6f4ea;
		color: #1e6b34;
	}

	.outcome.warning {
		background: #fff4e5;
		color: #8a4b00;
	}

	.outcome.error {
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
