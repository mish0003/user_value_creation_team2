<script lang="ts">
	import { onMount } from 'svelte';
	import { api, GATEWAY_URL } from '#lib/api.js';
	import { formatDate, formatPrice } from '#lib/webshop/orders.js';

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

	function orderTotal(order: Order): number {
		return order.lines.reduce((total, line) => total + line.quantity * line.unit_price_cents, 0);
	}

	onMount(async () => {
		try {
			// Goes through the API gateway: /webshop/... is forwarded to the web shop service
			const body = await api('/webshop/api/orders');
			orders = body.data.orders;
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not load the orders';
		} finally {
			isLoading = false;
		}
	});
</script>

<svelte:head>
	<title>Web shop – orders</title>
</svelte:head>

<h1>Orders</h1>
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
				<th>Products</th>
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
					<td>
						{#each order.lines as line (line.line_number)}
							<div>{line.quantity} × {line.sku}</div>
						{/each}
					</td>
					<td>{formatPrice(orderTotal(order))}</td>
					<td>{formatDate(order.promised_delivery_date)}</td>
					<td>{formatDate(order.required_delivery_date)}</td>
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

	.error {
		color: #b00020;
	}
</style>
