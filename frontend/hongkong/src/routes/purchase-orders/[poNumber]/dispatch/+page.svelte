<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { loadPurchaseOrders, type PurchaseOrder } from '#lib/hongkong/purchaseOrders.js';
	import {
		fullQuantities,
		quantityError,
		shortLines,
		describeShortLines,
		dispatchFewerUnits,
		type ShipQuantities,
		type PartialDispatchOutcome
	} from '#lib/hongkong/partialDispatch.js';
	import { stockBySku, type SkuStock } from '#lib/hongkong/blanks.js';
	import { loadProduction } from '#lib/hongkong/production.js';

	// Demo "dispatch fewer units than ordered" (US-HK-11): the supplier enters the units per line and dispatches
	const poNumber = $derived(page.params.poNumber ?? '');

	let purchaseOrder = $state<PurchaseOrder | null>(null);
	let loadError = $state('');
	let quantities = $state<ShipQuantities>({});
	let outcome = $state<PartialDispatchOutcome | null>(null);
	let isSending = $state(false);
	// The (demo) stock per SKU, so the supplier sees how many units can ship now
	let stock = $state<Map<string, SkuStock>>(new Map());

	const short = $derived(purchaseOrder ? shortLines(purchaseOrder, quantities) : []);
	const hasError = $derived(purchaseOrder ? purchaseOrder.lines.some((line) => quantityError(line, quantities[line.line_number]) !== null) : true);

	onMount(async () => {
		try {
			const purchaseOrders = await loadPurchaseOrders();
			stock = stockBySku(purchaseOrders, loadProduction());
			purchaseOrder = purchaseOrders.find((candidate) => candidate.po_number === poNumber) ?? null;
			if (purchaseOrder) quantities = fullQuantities(purchaseOrder);
			else loadError = `Purchase order ${poNumber} does not exist`;
		} catch (error) {
			loadError = error instanceof Error ? error.message : 'Could not load the purchase order';
		}
	});

	async function send(event: SubmitEvent) {
		event.preventDefault();
		if (!purchaseOrder || hasError) return;
		isSending = true;
		outcome = await dispatchFewerUnits(purchaseOrder, quantities);
		isSending = false;
		if (outcome.kind !== 'error') purchaseOrder = { ...purchaseOrder, status: 'dispatched' };
	}
</script>

<svelte:head>
	<title>Dispatch {poNumber} – Hong Kong supplier</title>
</svelte:head>

<div class="page">
	<p><a href="/">← All purchase orders</a></p>
	<h1>Dispatch fewer units – {poNumber}</h1>
	<p>
		Demo: ship fewer units than ordered. The purchase order is dispatched in one shipment; the missing units do not
		follow. The control tower sees which lines were shipped short.
	</p>

	{#if loadError}
		<p class="outcome error" role="alert">{loadError}</p>
	{:else if !purchaseOrder}
		<p>Loading purchase order…</p>
	{:else}
		{#if outcome}
			<p class="outcome {outcome.kind}" role="status">{outcome.message}</p>
		{/if}

		{#if purchaseOrder.status !== 'received'}
			<p>This purchase order is dispatched. <a href="/">Back to the list</a></p>
		{:else}
			<form onsubmit={send}>
				<table>
					<thead>
						<tr>
							<th>Line</th>
							<th>SKU</th>
							<th class="number">Ordered</th>
							<th class="number">Available</th>
							<th class="number">Ship now</th>
						</tr>
					</thead>
					<tbody>
						{#each purchaseOrder.lines as line (line.line_number)}
							{@const error = quantityError(line, quantities[line.line_number])}
							{@const available = stock.get(line.sku)?.available}
							<tr>
								<td>{line.line_number}</td>
								<td>{line.sku}</td>
								<td class="number">{line.quantity}</td>
								<td class="number" class:short={available !== undefined && available < line.quantity}>{available ?? '–'}</td>
								<td class="number">
									<input
										type="number"
										min="1"
										max={line.quantity}
										step="1"
										required
										aria-label="Units of {line.sku} to ship"
										aria-invalid={error !== null}
										bind:value={quantities[line.line_number]}
									/>
									{#if error}<div class="field-error">{error}</div>{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>

				<p>
					{#if short.length > 0}
						Shipped short: {describeShortLines(short)}.
					{:else}
						Every line ships in full. Lower a quantity to ship fewer units.
					{/if}
				</p>
				<button type="submit" disabled={isSending || hasError}>
					{isSending ? 'Dispatching…' : 'Dispatch these quantities'}
				</button>
			</form>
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

	table {
		border-collapse: collapse;
		min-width: 28rem;
	}

	th,
	td {
		text-align: left;
		padding: 0.5rem;
		border-bottom: 1px solid #ddd;
		vertical-align: top;
	}

	.number {
		text-align: right;
	}

	input {
		width: 6rem;
	}

	/* Fewer units available than ordered: lower "Ship now" to this number */
	.short {
		color: #7a4500;
		font-weight: 650;
	}

	.field-error {
		color: #b00020;
		font-size: 0.875rem;
	}

	/* Green dispatched and told, amber dispatched but the control tower was down, red not dispatched */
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
</style>
