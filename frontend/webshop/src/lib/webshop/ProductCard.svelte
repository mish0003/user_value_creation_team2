<script lang="ts">
	import { untrack } from 'svelte';
	import { coloursFor, defaultVariant, findVariant, productImage, sizesFor, swatch, type ProductGroup } from './catalogue';
	import { formatPrice, OUT_OF_STOCK_NOTICE, type Product } from './orders';
	import ProductImage from './ProductImage.svelte';

	// US-WS-03: one product with its sizes and colours. Choosing a size and colour picks the SKU.
	let {
		group,
		onadd
	}: { group: ProductGroup; onadd: (product: Product, quantity: number) => void } = $props();

	// The card starts on the first variant in stock; each card is keyed by product name, so this runs once per product
	const start = untrack(() => defaultVariant(group));
	let size = $state<string | null>(start.size);
	let colour = $state<string | null>(start.colour);
	let quantity = $state(1);

	const variant = $derived(findVariant(group, size, colour));
	const inStock = $derived(!!variant && variant.available_quantity > 0);

	// Picking a size or colour never changes the other choice. When the combination does not exist,
	// the card says which sizes the chosen colour comes in, and the customer picks one of them.
	const sizesForColour = $derived(sizesFor(group, colour));
	const coloursForSize = $derived(coloursFor(group, size));

	function add(event: SubmitEvent) {
		event.preventDefault();
		if (!variant || !inStock) return;
		onadd(variant, Math.max(1, Math.floor(quantity || 1)));
		quantity = 1;
	}
</script>

<article class="card flex flex-col overflow-hidden">
	<!-- The photo fills the card from edge to edge; without stock it is faded -->
	<div class={variant && !inStock ? 'opacity-50' : ''}>
		<ProductImage src={productImage(variant ?? start)} alt={group.name} />
	</div>

	<form class="flex flex-1 flex-col gap-5 p-5" onsubmit={add}>
		<div>
			<div class="flex items-baseline justify-between gap-3">
				<h3 class="text-xl font-semibold">{group.name}</h3>
				<p class="text-xl font-bold text-brand tabular-nums">{formatPrice(variant?.unit_price_cents ?? group.fromPriceCents)}</p>
			</div>
			<p class="text-sm">
				{#if !variant}
					<span class="font-medium text-warning">
						{#if colour && sizesForColour.length > 0}
							{colour} comes in size {sizesForColour.join(', ')}. Choose that size to order it.
						{:else}
							Not available in this combination
						{/if}
					</span>
				{:else if inStock}
					<span class="text-ink-soft">{variant.available_quantity} in stock</span>
				{:else}
					<span class="font-medium text-danger">{OUT_OF_STOCK_NOTICE}</span>
				{/if}
			</p>
		</div>

		<div class="flex flex-wrap gap-x-6 gap-y-3">
			{#if group.sizes.length > 0}
				<fieldset>
					<legend class="mb-1.5 text-sm text-ink-soft">Size</legend>
					<div class="flex flex-wrap gap-1.5">
						{#each group.sizes as option (option)}
							<button
								type="button"
								aria-pressed={size === option}
								aria-label={sizesForColour.includes(option) ? option : `${option}, not available in ${colour}`}
								onclick={() => (size = option)}
								class={[
									'h-9 min-w-9 cursor-pointer rounded-md border border-ink/20 px-2.5 text-sm font-medium hover:border-ink aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-white',
									!sizesForColour.includes(option) && 'text-ink-soft line-through decoration-1'
								]}
							>
								{option}
							</button>
						{/each}
					</div>
				</fieldset>
			{/if}

			{#if group.colours.length > 0}
				<fieldset>
					<legend class="mb-1.5 text-sm text-ink-soft">Colour: <span class="text-ink">{colour ?? 'not chosen'}</span></legend>
					<div class="flex flex-wrap gap-2">
						{#each group.colours as option (option)}
							<button
								type="button"
								aria-pressed={colour === option}
								aria-label={coloursForSize.includes(option) ? option : `${option}, not available in size ${size}`}
								title={coloursForSize.includes(option) ? option : `${option}, not in size ${size}`}
								onclick={() => (colour = option)}
								class={[
									'relative size-9 cursor-pointer overflow-hidden rounded-full border border-ink/20 ring-offset-2 hover:border-ink aria-pressed:ring-2 aria-pressed:ring-brand',
									!coloursForSize.includes(option) && 'opacity-60'
								]}
								style:background-color={swatch(option)}
							>
								{#if !coloursForSize.includes(option)}
									<!-- A diagonal line: this colour does not exist in the chosen size -->
									<span class="absolute top-1/2 left-1/2 h-px w-[140%] -translate-x-1/2 -translate-y-1/2 -rotate-45 bg-ink/60" aria-hidden="true"></span>
								{/if}
							</button>
						{/each}
					</div>
				</fieldset>
			{/if}
		</div>

		<div class="mt-auto flex gap-2">
			<label class="w-20 shrink-0">
				<span class="sr-only">Quantity of {group.name}</span>
				<input class="input text-center" type="number" min="1" step="1" bind:value={quantity} disabled={!inStock} />
			</label>
			<button type="submit" class="btn-primary flex-1" disabled={!inStock}>Add to order</button>
		</div>
	</form>
</article>
