<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { formatDate, formatPrice, loadMyOrders, orderTotalCents, type MyOrder } from '#lib/webshop/orders.js';
	import { TRACKING_REFRESH_MS, originalPromisedDate, promisedDate } from '#lib/webshop/status.js';
	import StatusPill from '#lib/webshop/StatusPill.svelte';
	import { loginUrl } from '#lib/webshop/auth.js';
	import { session } from '#lib/webshop/session.svelte.js';

	// US-WS-10: the logged-in customer's own orders, with the status from the control tower
	let orders = $state<MyOrder[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

	// A business sends orders to different recipients, so its list shows who each order goes to
	const isBusiness = $derived(session.customer?.customer_type === 'B2B');

	// Loads the orders. A refresh that fails keeps the orders already shown, so the page does not flicker.
	async function load(firstTime: boolean) {
		const outcome = await loadMyOrders(session.token);
		isLoading = false;
		if (outcome.ok) {
			orders = outcome.value;
			errorMessage = '';
		} else if (outcome.loginRequired) {
			session.end();
			await goto(loginUrl(outcome.loginRequired, '/orders'));
		} else if (firstTime) {
			errorMessage = outcome.message;
		}
	}

	onMount(() => {
		if (!session.customer) {
			void goto(loginUrl('login', '/orders'));
			return;
		}
		void load(true);
		// US-CT-23: a changed status or promised date shows up within a minute, without reloading
		const timer = setInterval(() => void load(false), TRACKING_REFRESH_MS);
		return () => clearInterval(timer);
	});
</script>

<svelte:head>
	<title>GIFTS-4-U – my orders</title>
</svelte:head>

<div class="mb-8 flex flex-wrap items-end justify-between gap-4">
	<div>
		<h1>My orders</h1>
		<p class="hint mt-1">The status updates by itself every 30 seconds.</p>
	</div>
	<a class="btn-secondary" href="/">Order more gifts</a>
</div>

{#if isLoading}
	<p class="hint" aria-busy="true">Loading your orders…</p>
{:else if errorMessage}
	<p class="notice-error">Could not load your orders: {errorMessage}</p>
{:else if orders.length === 0}
	<div class="rounded-card border border-line px-6 py-16 text-center">
		<h2>You have no orders yet</h2>
		<p class="hint mt-2">Your orders and where they are will show up here.</p>
		<a class="btn-primary mt-6" href="/">Choose gifts</a>
	</div>
{:else}
	<ul class="divide-y divide-line border-y border-line">
		{#each orders as order (order.order_number)}
			{@const original = originalPromisedDate(order)}
			{@const items = order.lines.reduce((total, line) => total + line.quantity, 0)}
			<li>
				<a
					href="/orders/{order.order_number}"
					class="-mx-3 grid gap-4 rounded-md px-3 py-5 text-ink no-underline hover:bg-surface hover:no-underline sm:grid-cols-[1.2fr_1fr_1fr_auto] sm:items-center"
				>
					<div>
						<p class="font-semibold">{order.order_number}</p>
						<p class="hint">
							Placed on {formatDate(order.created_at.slice(0, 10))} · {items} {items === 1 ? 'item' : 'items'}
						</p>
						{#if isBusiness}<p class="hint">To {order.recipient_name}, {order.city}</p>{/if}
					</div>
					<div>
						<p class="meta">Promised delivery</p>
						<p class="mt-0.5 font-medium">{formatDate(promisedDate(order))}</p>
						{#if original}<p class="text-xs font-medium text-warning">Changed, was {formatDate(original)}</p>{/if}
					</div>
					<div>
						<StatusPill tracking={order.tracking} />
					</div>
					<p class="flex items-center justify-between gap-4 font-semibold sm:justify-end">
						{formatPrice(orderTotalCents(order))}
						<span class="text-ink-soft" aria-hidden="true">→</span>
					</p>
				</a>
			</li>
		{/each}
	</ul>
{/if}
