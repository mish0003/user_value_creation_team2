<script lang="ts">
	import { tick, untrack } from 'svelte';
	import type { SkuItem, SkuStock } from './blanks.js';
	import { MAX_PRODUCTION_UNITS, productionUnitsError } from './production.js';

	// "Produce more": a window over the page where the supplier chooses a SKU and how many units to make.
	// It opens when the page sets `sku`, and starts with the shortage of that SKU (or 100 when nothing is short).
	// A native <dialog>: Escape and Cancel close it, and the keyboard focus stays inside while it is open.
	let {
		sku,
		items,
		stock,
		onproduce,
		onclose,
		onreset
	}: {
		sku: string | null;
		// Every SKU of the catalog, also the ones added with "New product"
		items: SkuItem[];
		stock: Map<string, SkuStock>;
		onproduce: (sku: string, units: number) => void;
		onclose: () => void;
		onreset: () => void;
	} = $props();

	const PRESETS = [100, 250, 500];

	let dialog = $state<HTMLDialogElement | null>(null);
	let unitsInput = $state<HTMLInputElement | null>(null);
	let selectedSku = $state('');
	let units = $state<number | null>(null);
	let showError = $state(false);

	let selected = $derived(items.find(({ variant }) => variant.sku === selectedSku));
	let selectedStock = $derived(stock.get(selectedSku));
	let short = $derived(shortOf(selectedSku));
	let error = $derived(productionUnitsError(units));

	function shortOf(skuCode: string): number {
		const skuStock = stock.get(skuCode);
		return skuStock ? Math.max(0, skuStock.onOpenOrders - skuStock.available) : 0;
	}

	// Start with the shortage, so one click on "Produce" covers the open orders
	function startWith(skuCode: string) {
		selectedSku = skuCode;
		units = shortOf(skuCode) || 100;
		showError = false;
	}

	$effect(() => {
		if (!sku || !dialog || dialog.open) return;
		const skuCode = sku;
		untrack(() => startWith(skuCode));
		dialog.showModal();
		void tick().then(() => unitsInput?.select());
	});

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (error || units === null) {
			showError = true;
			unitsInput?.focus();
			return;
		}
		onproduce(selectedSku, units);
		dialog?.close();
	}

	function reset() {
		onreset();
		dialog?.close();
	}
</script>

<dialog bind:this={dialog} class="produce" aria-labelledby="produce-heading" {onclose}>
	<form onsubmit={submit} novalidate>
		<div class="head">
			<h2 id="produce-heading">Produce more</h2>
			<button type="button" class="close" aria-label="Close" onclick={() => dialog?.close()}>✕</button>
		</div>

		{#if selected}
			<div class="product">
				{#if selected.variant.image ?? selected.blank.image}
					<img src={selected.variant.image ?? selected.blank.image} alt="" width="96" height="64" />
				{:else}
					<span class="no-photo" aria-hidden="true">{selected.blank.name.slice(0, 1)}</span>
				{/if}
				<div>
					<strong>{selected.blank.name}</strong>
					<span><code>{selected.variant.sku}</code> {selected.variant.size} · {selected.variant.colour}</span>
				</div>
			</div>
		{/if}

		<label class="field">
			SKU
			<select bind:value={selectedSku} onchange={() => startWith(selectedSku)}>
				{#each items as { blank, variant } (variant.sku)}
					<option value={variant.sku}>{variant.sku} – {blank.name}, {variant.size} · {variant.colour}</option>
				{/each}
			</select>
		</label>

		{#if selectedStock}
			<dl class="numbers">
				<div>
					<dt>Available</dt>
					<dd>{selectedStock.available}</dd>
				</div>
				<div>
					<dt>On order</dt>
					<dd>{selectedStock.onOpenOrders}</dd>
				</div>
				<div class:short={short > 0}>
					<dt>Short</dt>
					<dd>{short}</dd>
				</div>
			</dl>
		{/if}

		<label class="field">
			Units to produce
			<input
				bind:this={unitsInput}
				type="number"
				min="1"
				max={MAX_PRODUCTION_UNITS}
				step="1"
				bind:value={units}
				aria-invalid={showError && error !== null}
				aria-describedby="produce-hint"
			/>
		</label>

		<div class="presets" role="group" aria-label="Quick amounts">
			{#if short > 0}
				<button type="button" class="preset" class:chosen={units === short} onclick={() => (units = short)}>
					Shortage: {short}
				</button>
			{/if}
			{#each PRESETS as amount (amount)}
				<button type="button" class="preset" class:chosen={units === amount} onclick={() => (units = amount)}>
					{amount}
				</button>
			{/each}
		</div>

		<p id="produce-hint" class="hint" class:invalid={showError && error !== null}>
			{#if showError && error}
				{error}
			{:else if selectedStock && units && !error}
				After this: <strong>{selectedStock.available + units}</strong> available
			{/if}
		</p>

		<div class="buttons">
			<button type="submit">Produce{units && !error ? ` ${units} units` : ''}</button>
			<button type="button" class="hk-button secondary" onclick={() => dialog?.close()}>Cancel</button>
			<button type="button" class="reset" onclick={reset}>Reset demo data</button>
		</div>
	</form>
</dialog>

<style>
	.produce {
		width: min(30rem, calc(100vw - 2rem));
		padding: 0;
		border: 0;
		border-top: 4px solid var(--hk-red);
		border-radius: 14px;
		background: #fff;
		color: var(--hk-ink);
		box-shadow: 0 20px 60px rgb(0 0 0 / 0.3);
	}

	.produce::backdrop {
		background: rgb(34 27 23 / 0.5);
	}

	form {
		display: grid;
		gap: 1rem;
		padding: 1.25rem 1.5rem 1.4rem;
	}

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.produce .head h2 {
		margin: 0;
		font-size: 20px;
	}

	.head .close {
		padding: 0.3rem 0.55rem;
		border-color: transparent;
		background: transparent;
		color: var(--hk-muted);
	}

	.head .close:hover:not(:disabled) {
		border-color: transparent;
		background: var(--hk-page);
		color: var(--hk-ink);
	}

	.product {
		display: flex;
		align-items: center;
		gap: 0.9rem;
		padding: 0.6rem;
		border: 1px solid var(--hk-line);
		border-radius: 10px;
		background: var(--hk-page);
	}

	.product img {
		width: 96px;
		height: 64px;
		object-fit: cover;
		border-radius: 6px;
	}

	.no-photo {
		display: grid;
		place-items: center;
		width: 96px;
		height: 64px;
		border-radius: 6px;
		background: linear-gradient(135deg, var(--hk-cream), var(--hk-red-soft));
		color: var(--hk-red);
		font-size: 26px;
		font-weight: 800;
	}

	.product div {
		display: grid;
		gap: 0.1rem;
	}

	.product span {
		color: var(--hk-muted);
		font-size: 13.5px;
	}

	code {
		font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
		font-weight: 600;
	}

	.field {
		display: grid;
		gap: 0.35rem;
	}

	.numbers {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.5rem;
		margin: 0;
	}

	.numbers div {
		padding: 0.5rem 0.7rem;
		border: 1px solid var(--hk-line);
		border-radius: 8px;
	}

	.numbers dt {
		color: var(--hk-muted);
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.numbers dd {
		margin: 0;
		font-size: 20px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.numbers .short {
		border-color: #e9b45c;
		background: #fff8ea;
		color: #7a4500;
	}

	.presets {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin-top: -0.4rem;
	}

	.presets .preset {
		padding: 0.3rem 0.75rem;
		border-color: var(--hk-line);
		border-radius: 999px;
		background: #fff;
		color: var(--hk-ink);
		font-size: 13px;
		font-weight: 600;
	}

	.presets .preset:hover:not(:disabled) {
		border-color: var(--hk-red);
		background: var(--hk-red-soft);
		color: var(--hk-red-dark);
	}

	.presets .preset.chosen {
		border-color: var(--hk-red);
		background: var(--hk-red-soft);
		color: var(--hk-red-dark);
	}

	.hint {
		min-height: 1.4em;
		margin: -0.25rem 0 0;
		color: var(--hk-muted);
		font-size: 14px;
	}

	.hint.invalid {
		color: #b00020;
		font-weight: 600;
	}

	.buttons {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	/* Resetting the demo data (stock and new products) is rare, so it is a quiet text button on the right */
	.buttons .reset {
		margin-left: auto;
		padding: 0.3rem 0.4rem;
		border-color: transparent;
		background: transparent;
		color: var(--hk-muted);
		font-size: 13px;
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.buttons .reset:hover:not(:disabled) {
		border-color: transparent;
		background: transparent;
		color: var(--hk-red-dark);
	}
</style>
