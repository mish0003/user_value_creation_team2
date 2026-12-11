<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { formatDate, formatPrice, loadMyOrders, orderTotalCents, type MyOrder } from '#lib/webshop/orders.js';
	import {
		TRACKING_REFRESH_MS,
		exceptionLabels,
		originalPromisedDate,
		promisedDate,
		statusLabel
	} from '#lib/webshop/status.js';
	import { loginUrl } from '#lib/webshop/auth.js';
	import { session } from '#lib/webshop/session.svelte.js';

	// US-WS-10: the logged-in customer's own orders, with the status from the control tower
	let orders = $state<MyOrder[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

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
	<title>Web shop – my orders</title>
</svelte:head>

<h1>My orders</h1>

{#if isLoading}
	<p>Loading your orders…</p>
{:else if errorMessage}
	<p class="error">Could not load your orders: {errorMessage}</p>
{:else if orders.length === 0}
	<p>You have no orders yet. <a href="/">Choose products</a></p>
{:else}
	<table>
		<thead>
			<tr>
				<th>Order</th>
				<th>Placed on</th>
				<th>Products</th>
				<th>Total</th>
				<th>Promised delivery</th>
				<th>Status</th>
			</tr>
		</thead>
		<tbody>
			{#each orders as order (order.order_number)}
				{@const problems = exceptionLabels(order.tracking)}
				{@const original = originalPromisedDate(order)}
				<tr>
					<td><a href="/orders/{order.order_number}">{order.order_number}</a></td>
					<td>{formatDate(order.created_at.slice(0, 10))}</td>
					<td>{order.lines.reduce((total, line) => total + line.quantity, 0)}</td>
					<td>{formatPrice(orderTotalCents(order))}</td>
					<td>
						{formatDate(promisedDate(order))}
						{#if original}
							<span class="changed">Changed, was {formatDate(original)}</span>
						{/if}
					</td>
					<td>
						<span class:muted={!order.tracking.available}>{statusLabel(order.tracking)}</span>
						{#each problems as problem (problem)}
							<span class="problem">{problem}</span>
						{/each}
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
{/if}

<style>
	table {
		width: 100%;
		border-collapse: collapse;
	}

	th,
	td {
		text-align: left;
		padding: 0.5rem;
		border-bottom: 1px solid #ddd;
		vertical-align: top;
	}

	.problem {
		display: block;
		color: #b00020;
		font-size: 0.9rem;
	}

	.changed {
		display: block;
		font-size: 0.9rem;
	}

	.muted {
		color: #555;
	}

	.error {
		color: #b00020;
	}
</style>
