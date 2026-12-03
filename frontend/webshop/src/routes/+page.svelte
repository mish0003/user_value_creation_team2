<script lang="ts">
	import { onMount } from 'svelte';
	import { api, GATEWAY_URL } from '#lib/api.js';
	import {
		loadProducts,
		placeOrder,
		productLabel,
		emptyAddress,
		addressFor,
		type Product,
		type PlaceOrderOutcome
	} from '#lib/webshop/orders.js';
	import { goto } from '$app/navigation';
	import { displayName, loginUrl } from '#lib/webshop/auth.js';
	import { session } from '#lib/webshop/session.svelte.js';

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
			errorMessage = '';
		} catch (error) {
			// Show a clear message instead of an empty page when the API is not running
			errorMessage = error instanceof Error ? error.message : 'Could not load the orders';
		} finally {
			isLoading = false;
		}
	}

	// The order form (T16): one product, a quantity and the delivery address
	let products = $state<Product[]>([]);
	let productError = $state('');
	let sku = $state('');
	let quantity = $state(1);
	let address = $state(emptyAddress());
	let requiredDeliveryDate = $state('');
	let isPlacing = $state(false);
	let outcome = $state<PlaceOrderOutcome | null>(null);

	let selectedProduct = $derived(products.find((p) => p.sku === sku));

	// Fill in the customer's name and saved address once per logged-in customer;
	// after that the customer can change or clear any field freely
	let prefilledFor = '';
	$effect(() => {
		const customer = session.customer;
		if (customer && customer.email !== prefilledFor) {
			prefilledFor = customer.email;
			address = addressFor(customer);
		}
	});

	async function refreshProducts() {
		try {
			products = await loadProducts();
			productError = '';
			if (!sku && products.length > 0) sku = products[0].sku;
		} catch (error) {
			productError = error instanceof Error ? error.message : 'Could not load the products';
		}
	}

	async function handlePlaceOrder(event: SubmitEvent) {
		event.preventDefault();
		isPlacing = true;
		outcome = await placeOrder(
			{ sku, quantity, delivery_address: address, required_delivery_date: requiredDeliveryDate },
			session.token
		);
		isPlacing = false;
		// The token was refused (expired, invalid or logged out): log in again and come back here
		if (outcome.loginRequired) {
			session.end();
			await goto(loginUrl(outcome.loginRequired, '/'));
			return;
		}
		// Show the new order in the list, and the new available stock in the dropdown
		await Promise.all([loadOrders(), refreshProducts()]);
	}

	// Load the list and the products when the page opens in the browser
	onMount(() => {
		void loadOrders();
		void refreshProducts();
	});
</script>

<svelte:head>
	<title>Web shop – orders</title>
</svelte:head>

<div class="page">
	<h1>Web shop (GIFTS-4-U)</h1>

	<section class="order-form">
		<h2>Place an order</h2>
		{#if !session.customer}
			<!-- US-WS-02: orders can only be placed while logged in -->
			<p><a href="/login">Log in</a> or <a href="/register">register</a> to place an order.</p>
		{:else if productError}
			<p class="error">Could not load the products from the warehouse: {productError}.</p>
		{:else}
			<p class="hint">Ordering as {displayName(session.customer)}, {session.customer.customer_type} customer.</p>
			<form onsubmit={handlePlaceOrder}>
				<label>
					Product
					<select bind:value={sku} required>
						{#each products as product (product.sku)}
							<option value={product.sku}>
								{productLabel(product)} – {formatPrice(product.unit_price_cents)} ({product.available_quantity} available)
							</option>
						{/each}
					</select>
				</label>

				<label>
					Quantity
					<input type="number" min="1" max="1000" step="1" bind:value={quantity} required />
				</label>

				{#if selectedProduct}
					<p class="total">Total: {formatPrice(selectedProduct.unit_price_cents * (quantity || 0))}</p>
				{/if}

				<fieldset>
					<legend>Delivery address</legend>
					<label>Name <input bind:value={address.recipient_name} required /></label>
					<label>Street <input bind:value={address.street} required /></label>
					<label>House number <input bind:value={address.house_number} required /></label>
					<label>Postal code <input bind:value={address.postal_code} required /></label>
					<label>City <input bind:value={address.city} required /></label>
					<label>Country (2 letters) <input bind:value={address.country} minlength="2" maxlength="2" required /></label>
				</fieldset>

				<label>
					Required delivery date (optional)
					<input type="date" bind:value={requiredDeliveryDate} />
					<span class="hint">Leave empty for the promised date: 5 working days from today.</span>
				</label>

				<button type="submit" disabled={isPlacing || products.length === 0}>
					{isPlacing ? 'Placing order…' : 'Place order'}
				</button>
			</form>
		{/if}

		{#if outcome}
			<p class="outcome {outcome.kind}" role="status">{outcome.message}</p>
		{/if}
	</section>

	<h2>Orders</h2>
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
</div>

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
	}

	.error {
		color: #b00020;
	}

	.order-form {
		margin-bottom: 2rem;
	}

	form {
		display: grid;
		gap: 0.75rem;
		max-width: 480px;
	}

	label {
		display: grid;
		gap: 0.25rem;
	}

	fieldset {
		display: grid;
		gap: 0.5rem;
		border: 1px solid #ddd;
		padding: 0.75rem;
	}

	button {
		justify-self: start;
		padding: 0.5rem 1rem;
	}

	.hint {
		color: #555;
		font-size: 0.9rem;
	}

	.total {
		margin: 0;
		font-weight: 600;
	}

	.outcome {
		padding: 0.5rem 0.75rem;
		border-radius: 4px;
	}

	.outcome.success {
		background: #e6f4ea;
	}

	.outcome.warning {
		background: #fff4e5;
	}

	.outcome.error {
		background: #fdecea;
		color: #b00020;
	}
</style>
