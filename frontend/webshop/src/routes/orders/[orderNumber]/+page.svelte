<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		chosenDate,
		formatDate,
		formatPrice,
		loadMyOrder,
		loadProducts,
		orderTotalCents,
		productLabel,
		type MyOrder,
		type Product
	} from '#lib/webshop/orders.js';
	import {
		STATUS_STEPS,
		TRACKING_REFRESH_MS,
		exceptionLabels,
		originalPromisedDate,
		promisedDate,
		statusLabel,
		statusStep,
		stepLabel
	} from '#lib/webshop/status.js';
	import { loginUrl } from '#lib/webshop/auth.js';
	import { session } from '#lib/webshop/session.svelte.js';
	import Personalisation from '#lib/webshop/Personalisation.svelte';
	import ProductImage from '#lib/webshop/ProductImage.svelte';
	import { productImage } from '#lib/webshop/catalogue.js';
	import StatusPill from '#lib/webshop/StatusPill.svelte';

	// US-WS-10: one of the customer's own orders, with its lines, the promised delivery date and its status
	const orderNumber = $derived(page.params.orderNumber ?? '');

	let order = $state<MyOrder | null>(null);
	let products = $state<Product[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

	const productBySku = $derived(new Map(products.map((p) => [p.sku, p])));

	// Loads the order. A refresh that fails keeps the order already shown, so the page does not flicker.
	async function load(firstTime: boolean) {
		const outcome = await loadMyOrder(orderNumber, session.token);
		isLoading = false;
		if (outcome.ok) {
			order = outcome.value;
			errorMessage = '';
		} else if (outcome.loginRequired) {
			session.end();
			await goto(loginUrl(outcome.loginRequired, `/orders/${orderNumber}`));
		} else if (firstTime) {
			errorMessage = outcome.message;
		}
	}

	onMount(() => {
		if (!session.customer) {
			void goto(loginUrl('login', `/orders/${orderNumber}`));
			return;
		}
		// Product names come from the warehouse; without them the SKU is shown
		loadProducts().then((list) => (products = list)).catch(() => undefined);

		void load(true);
		// US-CT-23: a changed status or promised date shows up within a minute, without reloading
		const timer = setInterval(() => void load(false), TRACKING_REFRESH_MS);
		return () => clearInterval(timer);
	});
</script>

<svelte:head>
	<title>Order {orderNumber} | GIFTS-4-U</title>
</svelte:head>

<a href="/orders" class="mb-6 inline-flex items-center gap-1.5 text-sm font-medium text-ink-soft no-underline hover:text-ink">
	<span aria-hidden="true">←</span> My orders
</a>

{#if isLoading}
	<p class="hint" aria-busy="true">Loading the order…</p>
{:else if errorMessage}
	<h1 class="mb-6">Order {orderNumber}</h1>
	<p class="notice-error" role="alert">{errorMessage}</p>
{:else if order}
	{@const problems = exceptionLabels(order.tracking)}
	{@const original = originalPromisedDate(order)}
	{@const chosen = chosenDate(order)}
	{@const current = statusStep(order.tracking)}
	<div class="mb-8 flex flex-wrap items-start justify-between gap-4">
		<div>
			<h1>Order {order.order_number}</h1>
			<p class="hint mt-1">Placed on {formatDate(order.created_at.slice(0, 10))}</p>
		</div>
		<StatusPill tracking={order.tracking} />
	</div>

	<!-- US-WS-10: where the order is, from the control tower -->
	<section class="card mb-8 p-6" aria-label="Order status">
		<p class="sr-only" role="status">{statusLabel(order.tracking)}{problems.length ? `: ${problems.join(', ')}` : ''}</p>
		{#if current === -1}
			<p class="text-sm text-ink-soft">{statusLabel(order.tracking)}{order.tracking.available ? '' : '. The progress shows again when it is available.'}</p>
		{:else}
			<ol class="grid gap-3 sm:grid-cols-6 sm:gap-2">
				{#each STATUS_STEPS as stepName, index (stepName)}
					<li class="flex items-center gap-3 sm:flex-col sm:items-start sm:gap-2">
						<span
							class={[
								'h-1.5 w-8 shrink-0 rounded-full sm:w-full',
								index <= current ? 'bg-brand' : 'bg-ink/10',
								index === current && problems.length > 0 && 'bg-danger'
							]}
							aria-hidden="true"
						></span>
						<span class={['text-xs', index === current ? 'font-semibold text-ink' : index < current ? 'text-ink' : 'text-ink-soft']}>
							{stepLabel(stepName)}
						</span>
					</li>
				{/each}
			</ol>
		{/if}
	</section>

	<div class="grid items-start gap-8 lg:grid-cols-[1fr_22rem]">
		<section class="card px-6 py-1" aria-label="Products">
			<ul class="divide-y divide-line">
				{#each order.lines as line (line.line_number)}
					{@const product = productBySku.get(line.sku)}
					{@const name = product ? productLabel(product) : line.sku}
					<li class="flex gap-4 py-5">
						<ProductImage src={productImage(product)} alt={name} size="thumb" />
						<div class="min-w-0 flex-1">
							<div class="flex flex-wrap items-baseline justify-between gap-x-4">
								<p class="font-semibold">{name}</p>
								<p class="font-semibold">{formatPrice(line.quantity * line.unit_price_cents)}</p>
							</div>
							<p class="hint">{line.quantity} × {formatPrice(line.unit_price_cents)}</p>
							<Personalisation photoFile={line.photo_file} text={line.text} />
						</div>
					</li>
				{/each}
			</ul>
		</section>

		<aside class="card grid gap-4 p-6">
			<dl class="grid gap-4 text-sm">
				<div>
					<dt class="meta">Expected delivery</dt>
					<dd class="mt-1 font-medium">
						{formatDate(promisedDate(order))}
						{#if original}<span class="block text-xs text-warning">Changed, was {formatDate(original)}</span>{/if}
					</dd>
				</div>
				{#if chosen}
					<div>
						<dt class="meta">Your chosen date</dt>
						<dd class="mt-1">{formatDate(chosen)}</dd>
					</div>
				{/if}
				{#if order.delivery_address}
					<div>
						<dt class="meta">Deliver to</dt>
						<dd class="mt-1 leading-relaxed">
							{order.delivery_address.recipient_name}<br />
							{order.delivery_address.street} {order.delivery_address.house_number}<br />
							{order.delivery_address.postal_code} {order.delivery_address.city} ({order.delivery_address.country})
						</dd>
					</div>
				{/if}
			</dl>
			<p class="flex items-baseline justify-between border-t border-ink/15 pt-4">
				<span class="font-semibold">Total</span>
				<span class="text-2xl font-bold">{formatPrice(orderTotalCents(order))}</span>
			</p>
		</aside>
	</div>
{/if}
