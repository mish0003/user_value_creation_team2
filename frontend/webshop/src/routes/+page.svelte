<script lang="ts">
	import { onMount } from 'svelte';
	import { formatPrice, loadProducts, stockLabel, type Product } from '#lib/webshop/orders.js';
	import { cart } from '#lib/webshop/cart.svelte.js';

	// US-WS-03: every product from the warehouse product service, with its name, size, colour and stock.
	// The web shop only shows products; adding or editing them is done in the warehouse.
	let products = $state<Product[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');
	let quantities = $state<Record<string, number>>({});
	let lastAdded = $state('');

	async function refresh() {
		try {
			products = await loadProducts();
			errorMessage = '';
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not load the products';
		} finally {
			isLoading = false;
		}
	}

	function add(product: Product) {
		const quantity = quantities[product.sku] || 1;
		cart.add(product.sku, quantity);
		quantities[product.sku] = 1;
		lastAdded = `${quantity} × ${product.name} added to your order.`;
	}

	onMount(() => {
		void refresh();
	});
</script>

<svelte:head>
	<title>Web shop – products</title>
</svelte:head>

<h1>Products</h1>
<p>Choose your gifts. You can add a photo or text per product later.</p>

{#if lastAdded}
	<p class="added" role="status">{lastAdded} <a href="/order">Go to your order</a></p>
{/if}

{#if isLoading}
	<p>Loading products…</p>
{:else if errorMessage}
	<p class="error">Could not load the products from the warehouse: {errorMessage}.</p>
{:else if products.length === 0}
	<p>There are no products yet.</p>
{:else}
	<table>
		<thead>
			<tr>
				<th>Product</th>
				<th>Size</th>
				<th>Colour</th>
				<th>Price</th>
				<th>Stock</th>
				<th><span class="visually-hidden">Add to order</span></th>
			</tr>
		</thead>
		<tbody>
			{#each products as product (product.sku)}
				{@const inStock = product.available_quantity > 0}
				<tr>
					<td>{product.name}</td>
					<td>{product.size ?? '–'}</td>
					<td>{product.colour ?? '–'}</td>
					<td>{formatPrice(product.unit_price_cents)}</td>
					<td class:out={!inStock}>{stockLabel(product)}</td>
					<td class="add">
						<label>
							<span class="visually-hidden">Quantity of {product.name}</span>
							<input type="number" min="1" step="1" bind:value={quantities[product.sku]} placeholder="1" disabled={!inStock} />
						</label>
						<button type="button" onclick={() => add(product)} disabled={!inStock}>Add to order</button>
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
	}

	td.out {
		color: #b00020;
	}

	.add {
		display: flex;
		gap: 0.5rem;
		align-items: center;
	}

	.add input {
		width: 4.5rem;
	}

	.added {
		padding: 0.5rem 0.75rem;
		border-radius: 4px;
		background: #e6f4ea;
	}

	.error {
		color: #b00020;
	}

	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>
