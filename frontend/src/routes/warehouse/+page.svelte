<script lang="ts">
	import { onMount } from 'svelte';
	import { api, GATEWAY_URL } from '#lib/api.js';

	// One product as the warehouse API returns it (contracts.md, section 5.1)
	type Product = {
		sku: string;
		name: string;
		size: string | null;
		colour: string | null;
		unit_price_cents: number;
		available_quantity: number;
	};

	let products = $state<Product[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

	// Prices are whole euro cents (contracts.md, section 2): 1295 -> € 12,95
	function formatPrice(cents: number): string {
		return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format(cents / 100);
	}

	async function loadProducts() {
		try {
			// Goes through the API gateway: /warehouse/... is forwarded to the warehouse service
			const body = await api('/warehouse/api/products');
			products = body.data.products;
		} catch (error) {
			// Show a clear message instead of an empty page when the API is not running
			errorMessage = error instanceof Error ? error.message : 'Could not load the stock';
		} finally {
			isLoading = false;
		}
	}

	// Load the list when the page opens in the browser
	onMount(loadProducts);
</script>

<svelte:head>
	<title>Warehouse – stock</title>
</svelte:head>

<main>
	<h1>Warehouse (Middelburg)</h1>
	<p>All products in the warehouse with the quantity that is available to promise.</p>

	{#if isLoading}
		<p>Loading stock…</p>
	{:else if errorMessage}
		<p class="error">Could not load the stock: {errorMessage}. Is the API gateway running on {GATEWAY_URL}?</p>
	{:else if products.length === 0}
		<p>There are no products yet.</p>
	{:else}
		<table>
			<thead>
				<tr>
					<th>SKU</th>
					<th>Product</th>
					<th>Size</th>
					<th>Colour</th>
					<th>Price</th>
					<th>Available</th>
				</tr>
			</thead>
			<tbody>
				{#each products as product (product.sku)}
					<tr>
						<td>{product.sku}</td>
						<td>{product.name}</td>
						<td>{product.size ?? '-'}</td>
						<td>{product.colour ?? '-'}</td>
						<td>{formatPrice(product.unit_price_cents)}</td>
						<td>{product.available_quantity}</td>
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
