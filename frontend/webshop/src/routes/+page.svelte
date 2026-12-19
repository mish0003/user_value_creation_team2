<script lang="ts">
	import { onMount } from 'svelte';
	import { loadProducts, productLabel, type Product } from '#lib/webshop/orders.js';
	import { groupProducts } from '#lib/webshop/catalogue.js';
	import { NO_PRODUCTS } from '#lib/webshop/messages.js';
	import ProductCard from '#lib/webshop/ProductCard.svelte';
	import { cart } from '#lib/webshop/cart.svelte.js';
	import { session } from '#lib/webshop/session.svelte.js';

	// US-WS-03: every product from the warehouse product service, with its name, size, colour and stock.
	// The web shop only shows products; adding or editing them is done in the warehouse.
	let products = $state<Product[]>([]);
	let isLoading = $state(true);
	let loadFailed = $state(false);
	let lastAdded = $state('');

	const groups = $derived(groupProducts(products));
	const isBusiness = $derived(session.customer?.customer_type === 'B2B');

	async function refresh() {
		try {
			products = await loadProducts();
			loadFailed = false;
		} catch {
			loadFailed = true;
		} finally {
			isLoading = false;
		}
	}

	function add(product: Product, quantity: number) {
		cart.add(product.sku, quantity);
		lastAdded = `${quantity} × ${productLabel(product)} added to your order.`;
	}

	onMount(() => {
		void refresh();
	});
</script>

<svelte:head>
	<title>Personalised gifts | GIFTS-4-U</title>
</svelte:head>

<!-- Banner: what the shop does, with a real product photo -->
<section class="mb-12 grid overflow-hidden rounded-card md:grid-cols-2">
	<div class={['flex flex-col justify-center gap-5 p-8 text-white sm:p-12', isBusiness ? 'bg-brand-dark' : 'bg-brand']}>
		{#if isBusiness}
			<h1>Gifts for your team and customers</h1>
			<p class="max-w-md text-lg text-white/85">
				Order as many as you need, with your logo, a photo or a message on each one. Pick the date they must arrive.
			</p>
		{:else}
			<h1>Your photo on a mug, a <span class="whitespace-nowrap">T-shirt</span> or a teddy bear</h1>
			<p class="max-w-md text-lg text-white/85">
				Choose a gift, then upload a photo or write a message for it in your order. Delivered within 5 working days.
			</p>
		{/if}
		<a href="#gifts" class="btn-accent self-start">Choose a gift</a>
	</div>
	<!-- Two img elements: Svelte does not update a changed src while hydrating, and the session is only known in the browser -->
	{#if isBusiness}
		<img src="/products/mug.webp" alt="" class="hidden h-full min-h-72 w-full object-cover md:block" />
	{:else}
		<img src="/products/t-shirt.webp" alt="" class="hidden h-full min-h-72 w-full object-cover md:block" />
	{/if}
</section>

<div id="gifts" class="mb-6 flex scroll-mt-28 flex-wrap items-end justify-between gap-4">
	<h2 class="text-2xl">All gifts</h2>
	{#if lastAdded}
		<p class="notice flex flex-wrap items-center gap-x-3 gap-y-1 bg-brand text-white" role="status">
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="size-5 shrink-0 text-accent" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7" /></svg>
			{lastAdded}
			<a href="/order" class="font-semibold text-accent underline">Go to your order</a>
		</p>
	{/if}
</div>

{#if isLoading}
	<div class="grid gap-6 lg:gap-8 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading products">
		{#each [1, 2, 3] as placeholder (placeholder)}
			<div class="card overflow-hidden pb-5">
				<div class="aspect-[4/3] animate-pulse bg-page"></div>
				<div class="mx-5 mt-5 h-5 w-2/3 animate-pulse rounded bg-page"></div>
				<div class="mx-5 mt-2 h-4 w-1/3 animate-pulse rounded bg-page"></div>
			</div>
		{/each}
	</div>
{:else if loadFailed}
	<p class="notice-error" role="alert">{NO_PRODUCTS}</p>
{:else if groups.length === 0}
	<p class="notice-info">There are no products yet.</p>
{:else}
	<div class="grid gap-6 lg:gap-8 sm:grid-cols-2 lg:grid-cols-3">
		{#each groups as group (group.name)}
			<ProductCard {group} onadd={add} />
		{/each}
	</div>
{/if}
