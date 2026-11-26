<script lang="ts">
	import { onMount } from 'svelte';
	import { api, GATEWAY_URL } from '#lib/api.js';

	// One order line and one order as the web shop API returns them (GET /api/orders)
	type OrderLine = {
		line_number: number;
		sku: string;
		quantity: number;
		unit_price_cents: number;
	};

	type Order = {
		order_number: string;
		customer_type: string;
		recipient_name: string;
		city: string;
		required_delivery_date: string;
		promised_delivery_date: string;
		created_at: string;
		lines: OrderLine[];
	};

	let orders = $state<Order[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

	// Shows 2026-12-02 as 02-12-2026
	function formatDate(dateText: string): string {
		return new Date(dateText).toLocaleDateString('nl-NL');
	}

	// Prices are whole euro cents (contracts.md, section 2): 1295 -> € 12,95
	function formatPrice(cents: number): string {
		return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format(cents / 100);
	}

	function orderTotal(order: Order): number {
		return order.lines.reduce((total, line) => total + line.quantity * line.unit_price_cents, 0);
	}

	async function loadOrders() {
		try {
			// Goes through the API gateway: /webshop/... is forwarded to the web shop service
			const body = await api('/webshop/api/orders');
			orders = body.data.orders;
		} catch (error) {
			// Show a clear message instead of an empty page when the API is not running
			errorMessage = error instanceof Error ? error.message : 'Could not load the orders';
		} finally {
			isLoading = false;
		}
	}

	// Load the list when the page opens in the browser
	onMount(loadOrders);
</script>

<svelte:head>
	<title>Web shop – orders</title>
</svelte:head>

<main>
	<h1>Web shop (GIFTS-4-U)</h1>
	<p>All orders placed in the web shop.</p>

	{#if isLoading}
		<p>Loading orders…</p>
	{:else if errorMessage}
		<p class="error">Could not load the orders: {errorMessage}. Is the API gateway running on {GATEWAY_URL}?</p>
	{:else if orders.length === 0}
		<p>There are no orders yet.</p>
	{:else}
		<table>
			<thead>
				<tr>
					<th>Order number</th>
					<th>Customer</th>
					<th>Type</th>
					<th>Lines</th>
					<th>Total</th>
					<th>Promised delivery</th>
					<th>Required delivery</th>
				</tr>
			</thead>
			<tbody>
				{#each orders as order (order.order_number)}
					<tr>
						<td>{order.order_number}</td>
						<td>{order.recipient_name}, {order.city}</td>
						<td>{order.customer_type}</td>
						<td>{order.lines.length}</td>
						<td>{formatPrice(orderTotal(order))}</td>
						<td>{formatDate(order.promised_delivery_date)}</td>
						<td>{formatDate(order.required_delivery_date)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}
</main>

<style>
	main {
		font-family: system-ui, sans-serif;
		max-width: 900px;
		margin: 2rem auto;
		padding: 0 1rem;
	}

	table {
		width: 100%;
		border-collapse: collapse;
	}

	th,
	td {
		text-align: left;
		padding: 0.5rem;
		border-bottom: 1px solid #ddd;
	}

	.error {
		color: #b00020;
	}
</style>
