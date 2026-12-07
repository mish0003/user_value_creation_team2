<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		formatDate,
		formatPrice,
		loadMyOrder,
		loadProducts,
		orderTotalCents,
		productLabel,
		type MyOrder,
		type Product
	} from '#lib/webshop/orders.js';
	import { exceptionLabels, promisedDate, statusLabel } from '#lib/webshop/status.js';
	import { loginUrl } from '#lib/webshop/auth.js';
	import { session } from '#lib/webshop/session.svelte.js';
	import Personalisation from '#lib/webshop/Personalisation.svelte';

	// US-WS-10: one of the customer's own orders, with its lines, the promised delivery date and its status
	const orderNumber = $derived(page.params.orderNumber ?? '');

	let order = $state<MyOrder | null>(null);
	let products = $state<Product[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

	const productBySku = $derived(new Map(products.map((p) => [p.sku, p])));

	onMount(async () => {
		if (!session.customer) {
			await goto(loginUrl('login', `/orders/${orderNumber}`));
			return;
		}
		// Product names come from the warehouse; without them the SKU is shown
		loadProducts().then((list) => (products = list)).catch(() => undefined);

		const outcome = await loadMyOrder(orderNumber, session.token);
		isLoading = false;
		if (outcome.ok) {
			order = outcome.value;
		} else if (outcome.loginRequired) {
			session.end();
			await goto(loginUrl(outcome.loginRequired, `/orders/${orderNumber}`));
		} else {
			errorMessage = outcome.message;
		}
	});
</script>

<svelte:head>
	<title>Web shop – order {orderNumber}</title>
</svelte:head>

<p><a href="/orders">← My orders</a></p>

{#if isLoading}
	<p>Loading the order…</p>
{:else if errorMessage}
	<h1>Order {orderNumber}</h1>
	<p class="error">{errorMessage}</p>
{:else if order}
	{@const problems = exceptionLabels(order.tracking)}
	<h1>Order {order.order_number}</h1>

	<p class="status" role="status">
		<strong>{statusLabel(order.tracking)}</strong>
		{#each problems as problem (problem)}
			<span class="problem">{problem}</span>
		{/each}
	</p>

	<dl class="summary">
		<dt>Promised delivery date</dt>
		<dd>{formatDate(promisedDate(order))}</dd>
		<dt>Required delivery date</dt>
		<dd>{formatDate(order.required_delivery_date)}</dd>
		<dt>Placed on</dt>
		<dd>{formatDate(order.created_at.slice(0, 10))}</dd>
		{#if order.delivery_address}
			<dt>Deliver to</dt>
			<dd>
				{order.delivery_address.recipient_name}, {order.delivery_address.street}
				{order.delivery_address.house_number}, {order.delivery_address.postal_code}
				{order.delivery_address.city} ({order.delivery_address.country})
			</dd>
		{/if}
	</dl>

	<table>
		<thead>
			<tr><th>#</th><th>Product</th><th>Quantity</th><th>Price</th><th>Line total</th></tr>
		</thead>
		<tbody>
			{#each order.lines as line (line.line_number)}
				{@const product = productBySku.get(line.sku)}
				<tr>
					<td>{line.line_number}</td>
					<td>
						{product ? productLabel(product) : line.sku}<br />
						<Personalisation photoFile={line.photo_file} text={line.text} />
					</td>
					<td>{line.quantity}</td>
					<td>{formatPrice(line.unit_price_cents)}</td>
					<td>{formatPrice(line.quantity * line.unit_price_cents)}</td>
				</tr>
			{/each}
		</tbody>
		<tfoot>
			<tr><td colspan="4">Total</td><td><strong>{formatPrice(orderTotalCents(order))}</strong></td></tr>
		</tfoot>
	</table>
{/if}

<style>
	table {
		width: 100%;
		border-collapse: collapse;
		margin-top: 1rem;
	}

	th,
	td {
		text-align: left;
		padding: 0.5rem;
		border-bottom: 1px solid #ddd;
		vertical-align: top;
	}

	tfoot td {
		border-bottom: none;
	}

	.status {
		padding: 0.5rem 0.75rem;
		border-radius: 4px;
		background: #f1f3f4;
	}

	.problem {
		display: block;
		color: #b00020;
	}

	.summary {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 0.25rem 1rem;
	}

	.summary dt {
		font-weight: 600;
	}

	.summary dd {
		margin: 0;
	}

	.error {
		color: #b00020;
	}
</style>
