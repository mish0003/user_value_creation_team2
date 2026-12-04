<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import {
		addressFor,
		emptyAddress,
		formatDate,
		formatPrice,
		loadDeliveryDates,
		loadProducts,
		placeOrder,
		productLabel,
		reviewOrder,
		type OrderForm,
		type OrderReview,
		type PlacedOrder,
		type Product
	} from '#lib/webshop/orders.js';
	import { cartTotalCents } from '#lib/webshop/cart.js';
	import { cart } from '#lib/webshop/cart.svelte.js';
	import { displayName, loginUrl } from '#lib/webshop/auth.js';
	import { session } from '#lib/webshop/session.svelte.js';

	// The order page has three steps: edit the order, check the summary, and the confirmation
	let step = $state<'edit' | 'review' | 'placed'>('edit');

	let products = $state<Product[]>([]);
	let productError = $state('');
	let address = $state(emptyAddress());
	let requiredDeliveryDate = $state('');
	let promisedDeliveryDate = $state('');
	let earliestRequiredDate = $state('');

	let review = $state<OrderReview | null>(null);
	let placed = $state<{ order: PlacedOrder; lines: OrderReview['lines']; message: string; kind: string } | null>(null);
	let errorMessage = $state('');
	let isBusy = $state(false);

	const productBySku = $derived(new Map(products.map((p) => [p.sku, p])));
	const total = $derived(cartTotalCents(cart.lines, products));

	// Fill in the customer's name and saved address once per logged-in customer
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
		} catch (error) {
			productError = error instanceof Error ? error.message : 'Could not load the products';
		}
	}

	function form(): OrderForm {
		return { lines: cart.lines, delivery_address: address, required_delivery_date: requiredDeliveryDate };
	}

	async function toLogin(reason: 'expired' | 'login') {
		session.end();
		await goto(loginUrl(reason, '/order'));
	}

	// "Review order": the web shop checks the order and reserves nothing yet
	async function handleReview(event: SubmitEvent) {
		event.preventDefault();
		errorMessage = '';
		isBusy = true;
		const outcome = await reviewOrder(form(), session.token);
		isBusy = false;

		if (outcome.kind === 'review') {
			review = outcome.review;
			step = 'review';
		} else if (outcome.loginRequired) {
			await toLogin(outcome.loginRequired);
		} else {
			errorMessage = outcome.message;
		}
	}

	// "Confirm order": the warehouse reserves the stock and the web shop stores the order
	async function handleConfirm() {
		errorMessage = '';
		isBusy = true;
		const outcome = await placeOrder(form(), session.token);
		isBusy = false;

		if (outcome.kind === 'error') {
			if (outcome.loginRequired) await toLogin(outcome.loginRequired);
			else errorMessage = outcome.message;
			await refreshProducts();
		} else {
			placed = { order: outcome.order, lines: review?.lines ?? [], message: outcome.message, kind: outcome.kind };
			step = 'placed';
			cart.clear();
		}
	}

	onMount(async () => {
		void refreshProducts();
		try {
			const dates = await loadDeliveryDates();
			promisedDeliveryDate = dates.promised_delivery_date;
			earliestRequiredDate = dates.earliest_required_delivery_date;
		} catch {
			// The web shop checks the date again when reviewing; the picker then simply has no minimum
		}
	});
</script>

<svelte:head>
	<title>Web shop – your order</title>
</svelte:head>

{#if step === 'placed' && placed}
	<!-- US-WS-04: the confirmation lists every order line -->
	<h1>Thank you for your order</h1>
	<p class="outcome {placed.kind}" role="status">{placed.message}</p>
	<p>
		Order number <strong>{placed.order.order_number}</strong>. Promised delivery: <strong>{formatDate(placed.order.promised_delivery_date)}</strong>,
		required delivery: <strong>{formatDate(placed.order.required_delivery_date)}</strong>.
	</p>
	<table>
		<thead>
			<tr><th>#</th><th>Product</th><th>Quantity</th><th>Price</th><th>Line total</th></tr>
		</thead>
		<tbody>
			{#each placed.lines as line (line.line_number)}
				<tr>
					<td>{line.line_number}</td>
					<td>{productLabel(line)}</td>
					<td>{line.quantity}</td>
					<td>{formatPrice(line.unit_price_cents)}</td>
					<td>{formatPrice(line.line_total_cents)}</td>
				</tr>
			{/each}
		</tbody>
	</table>
	<p><a href="/">Continue shopping</a> · <a href="/orders">See all orders</a></p>
{:else if step === 'review' && review}
	<!-- US-WS-07: both delivery dates are shown before the customer confirms -->
	<h1>Check your order</h1>
	<table>
		<thead>
			<tr><th>#</th><th>Product</th><th>Quantity</th><th>Price</th><th>Line total</th></tr>
		</thead>
		<tbody>
			{#each review.lines as line (line.line_number)}
				<tr>
					<td>{line.line_number}</td>
					<td>{productLabel(line)}</td>
					<td>{line.quantity}</td>
					<td>{formatPrice(line.unit_price_cents)}</td>
					<td>{formatPrice(line.line_total_cents)}</td>
				</tr>
			{/each}
		</tbody>
		<tfoot>
			<tr><td colspan="4">Total</td><td><strong>{formatPrice(review.total_cents)}</strong></td></tr>
		</tfoot>
	</table>

	<dl class="summary">
		<dt>Deliver to</dt>
		<dd>
			{review.delivery_address.recipient_name}, {review.delivery_address.street}
			{review.delivery_address.house_number}, {review.delivery_address.postal_code}
			{review.delivery_address.city} ({review.delivery_address.country})
		</dd>
		<dt>Promised delivery date</dt>
		<dd>{formatDate(review.promised_delivery_date)} (5 working days)</dd>
		<dt>Required delivery date</dt>
		<dd>{formatDate(review.required_delivery_date)}</dd>
		<dt>Order type</dt>
		<dd>{review.customer_type}</dd>
	</dl>

	{#if errorMessage}
		<p class="outcome error" role="alert">{errorMessage}</p>
	{/if}

	<div class="actions">
		<button type="button" onclick={handleConfirm} disabled={isBusy}>{isBusy ? 'Placing order…' : 'Confirm order'}</button>
		<button type="button" class="secondary" onclick={() => (step = 'edit')} disabled={isBusy}>Back to edit</button>
	</div>
{:else}
	<h1>Your order</h1>

	{#if cart.lines.length === 0}
		<p>Your order is empty. <a href="/">Choose products</a></p>
	{:else if productError}
		<p class="error">Could not load the products from the warehouse: {productError}.</p>
	{:else}
		<table>
			<thead>
				<tr><th>Product</th><th>Price</th><th>Quantity</th><th>Line total</th><th><span class="visually-hidden">Remove</span></th></tr>
			</thead>
			<tbody>
				{#each cart.lines as line (line.sku)}
					{@const product = productBySku.get(line.sku)}
					<tr>
						<td>{product ? productLabel(product) : line.sku}</td>
						<td>{product ? formatPrice(product.unit_price_cents) : '–'}</td>
						<td>
							<label>
								<span class="visually-hidden">Quantity</span>
								<input
									type="number"
									min="1"
									max="1000"
									step="1"
									value={line.quantity}
									onchange={(event) => cart.setQuantity(line.sku, event.currentTarget.valueAsNumber)}
								/>
							</label>
						</td>
						<td>{product ? formatPrice(product.unit_price_cents * line.quantity) : '–'}</td>
						<td><button type="button" class="secondary" onclick={() => cart.remove(line.sku)}>Remove</button></td>
					</tr>
				{/each}
			</tbody>
			<tfoot>
				<tr><td colspan="3">Total</td><td colspan="2"><strong>{formatPrice(total)}</strong></td></tr>
			</tfoot>
		</table>

		{#if !session.customer}
			<!-- US-WS-02: orders can only be placed while logged in -->
			<p class="outcome warning">
				<a href={loginUrl('login', '/order')}>Log in</a> or <a href="/register">register</a> to place your order.
			</p>
		{:else}
			<form onsubmit={handleReview}>
				<p class="hint">Ordering as {displayName(session.customer)}, {session.customer.customer_type} customer.</p>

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
					<!-- US-WS-07: dates before the promised delivery date cannot be chosen -->
					<input type="date" min={earliestRequiredDate || undefined} bind:value={requiredDeliveryDate} />
					{#if promisedDeliveryDate}
						<span class="hint">Promised delivery: {formatDate(promisedDeliveryDate)} (5 working days). Leave empty for that date.</span>
					{/if}
				</label>

				{#if errorMessage}
					<p class="outcome error" role="alert">{errorMessage}</p>
				{/if}

				<button type="submit" disabled={isBusy}>{isBusy ? 'Checking…' : 'Review order'}</button>
			</form>
		{/if}
	{/if}
{/if}

<style>
	table {
		width: 100%;
		border-collapse: collapse;
		margin-bottom: 1rem;
	}

	th,
	td {
		text-align: left;
		padding: 0.5rem;
		border-bottom: 1px solid #ddd;
	}

	td input {
		width: 5rem;
	}

	tfoot td {
		border-bottom: none;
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

	.actions {
		display: flex;
		gap: 0.75rem;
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

	.hint {
		color: #555;
		font-size: 0.9rem;
	}

	.error {
		color: #b00020;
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

	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>
