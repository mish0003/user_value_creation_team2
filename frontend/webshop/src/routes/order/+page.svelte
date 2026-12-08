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
		shortfallText,
		type OrderForm,
		type OrderReview,
		type PlacedOrder,
		type Product
	} from '#lib/webshop/orders.js';
	import { cartShortfalls, cartTotalCents, MAX_TEXT_LENGTH, type Shortfall } from '#lib/webshop/cart.js';
	import { photoSrc, uploadPhoto } from '#lib/webshop/photos.js';
	import Personalisation from '#lib/webshop/Personalisation.svelte';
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
	// Not enough stock, found by the web shop when reviewing (US-WS-08) or when confirming (US-WS-09)
	let stockProblem = $state<{ title: string; shortfalls: Shortfall[] } | null>(null);
	let errorMessage = $state('');
	let isBusy = $state(false);

	const productBySku = $derived(new Map(products.map((p) => [p.sku, p])));
	// US-WS-08: lines asking for more than the warehouse has, checked while the customer edits the order
	const shortfalls = $derived(cartShortfalls(cart.lines, products));
	const total = $derived(cartTotalCents(cart.lines, products));
	// US-WS-06: a personal account orders at most 1000 per product; a business account has no limit
	const maxPerLine = $derived(session.customer?.customer_type === 'B2B' ? undefined : 1000);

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
		const lines = cart.lines.map((line) => ({
			sku: line.sku,
			quantity: line.quantity,
			photo_file: line.photo_file,
			text: line.text.trim() === '' ? null : line.text
		}));
		return { lines, delivery_address: address, required_delivery_date: requiredDeliveryDate };
	}

	// US-WS-05: a photo per order line. It is uploaded straight away, and can be replaced or removed until
	// the order is confirmed. photoBusy and photoErrors are per line id.
	let photoBusy = $state<Record<string, boolean>>({});
	let photoErrors = $state<Record<string, string>>({});

	async function choosePhoto(lineId: string, event: Event & { currentTarget: HTMLInputElement }) {
		const input = event.currentTarget;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;

		photoErrors[lineId] = '';
		photoBusy[lineId] = true;
		const outcome = await uploadPhoto(file, session.token);
		photoBusy[lineId] = false;

		if (outcome.ok) {
			cart.setPhoto(lineId, outcome.fileName);
		} else if (outcome.loginRequired) {
			await toLogin(outcome.loginRequired);
		} else {
			photoErrors[lineId] = outcome.message;
		}
	}

	async function toLogin(reason: 'expired' | 'login') {
		session.end();
		await goto(loginUrl(reason, '/order'));
	}

	// "Review order": the web shop checks the order and the stock, and reserves nothing yet
	async function handleReview(event: SubmitEvent) {
		event.preventDefault();
		errorMessage = '';
		stockProblem = null;
		isBusy = true;
		const outcome = await reviewOrder(form(), session.token);
		isBusy = false;

		if (outcome.kind === 'review') {
			review = outcome.review;
			step = 'review';
		} else if (outcome.kind === 'shortage') {
			stockProblem = { title: outcome.message, shortfalls: outcome.shortfalls };
			await refreshProducts();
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
		} else if (outcome.kind === 'no_longer_available') {
			// US-WS-09: someone else bought the last units while this customer was ordering
			stockProblem = { title: outcome.message, shortfalls: outcome.shortfalls };
			step = 'edit';
			await refreshProducts();
		} else {
			placed = { order: outcome.order, lines: review?.lines ?? [], message: outcome.message, kind: outcome.kind };
			step = 'placed';
			cart.clear();
		}
	}

	// "I can order up to that amount" (US-WS-08)
	function lowerToAvailable(list: Shortfall[]) {
		cart.lowerToAvailable(list);
		stockProblem = null;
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
					<td>{productLabel(line)}<br /><Personalisation photoFile={line.photo_file} text={line.text} /></td>
					<td>{line.quantity}</td>
					<td>{formatPrice(line.unit_price_cents)}</td>
					<td>{formatPrice(line.line_total_cents)}</td>
				</tr>
			{/each}
		</tbody>
	</table>
	<p><a href="/">Continue shopping</a> · <a href="/orders/{placed.order.order_number}">Follow this order</a></p>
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
					<td>{productLabel(line)}<br /><Personalisation photoFile={line.photo_file} text={line.text} /></td>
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

	{#if stockProblem}
		<!-- US-WS-08 / US-WS-09: show the available quantity, and let the customer order up to that amount -->
		<div class="outcome error" role="alert">
			<strong>{stockProblem.title}</strong>
			<ul>
				{#each stockProblem.shortfalls as shortfall (shortfall.sku)}
					<li>{shortfallText(shortfall, products)}</li>
				{/each}
			</ul>
			<button type="button" onclick={() => lowerToAvailable(stockProblem!.shortfalls)}>Change to the available quantity</button>
		</div>
	{/if}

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
				{#each cart.lines as line (line.id)}
					{@const product = productBySku.get(line.sku)}
					{@const short = shortfalls.find((s) => s.sku === line.sku)}
					<tr class="line">
						<td>
							{product ? productLabel(product) : line.sku}
							{#if short}
								<span class="line-warning">{short.available === 0 ? 'None available' : `Only ${short.available} available`}</span>
							{/if}
						</td>
						<td>{product ? formatPrice(product.unit_price_cents) : '–'}</td>
						<td>
							<label>
								<span class="visually-hidden">Quantity</span>
								<input
									type="number"
									min="1"
									max={maxPerLine}
									step="1"
									value={line.quantity}
									aria-invalid={!!short}
									onchange={(event) => cart.setQuantity(line.id, event.currentTarget.valueAsNumber)}
								/>
							</label>
						</td>
						<td>{product ? formatPrice(product.unit_price_cents * line.quantity) : '–'}</td>
						<td><button type="button" class="secondary" onclick={() => cart.remove(line.id)}>Remove</button></td>
					</tr>
					<!-- US-WS-05: a photo and/or a text per order line, optional -->
					<tr class="personalise">
						<td colspan="5">
							<div class="personalise-row">
								<div class="photo">
									{#if line.photo_file}
										<img src={photoSrc(line.photo_file)} alt="Printed on {product ? productLabel(product) : line.sku}" />
										<label class="file-button">
											Replace photo
											<input type="file" accept="image/jpeg,image/png" onchange={(event) => choosePhoto(line.id, event)} disabled={photoBusy[line.id]} />
										</label>
										<button type="button" class="link" onclick={() => cart.setPhoto(line.id, null)}>Remove photo</button>
									{:else}
										<label class="file-button">
											{photoBusy[line.id] ? 'Uploading…' : 'Add photo'}
											<input type="file" accept="image/jpeg,image/png" onchange={(event) => choosePhoto(line.id, event)} disabled={photoBusy[line.id] || !session.customer} />
										</label>
										<span class="hint">JPEG or PNG, at most 10 MB</span>
									{/if}
									{#if photoErrors[line.id]}<span class="line-warning" role="alert">{photoErrors[line.id]}</span>{/if}
								</div>
								<label class="text">
									<span class="visually-hidden">Text to print</span>
									<input
										type="text"
										maxlength={MAX_TEXT_LENGTH}
										placeholder="Text to print (optional)"
										value={line.text}
										oninput={(event) => cart.setText(line.id, event.currentTarget.value)}
									/>
								</label>
							</div>
							{#if !session.customer}<span class="hint">Log in to add a photo.</span>{/if}
						</td>
					</tr>
				{/each}
			</tbody>
			<tfoot>
				<tr><td colspan="3">Total</td><td colspan="2"><strong>{formatPrice(total)}</strong></td></tr>
			</tfoot>
		</table>

		{#if shortfalls.length > 0 && !stockProblem}
			<p class="outcome warning" role="status">
				Not enough stock for some products. Lower the quantity, or
				<button type="button" class="link" onclick={() => lowerToAvailable(shortfalls)}>change to the available quantity</button>.
			</p>
		{/if}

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

				<button type="submit" disabled={isBusy || shortfalls.length > 0 || Object.values(photoBusy).some(Boolean)}>{isBusy ? 'Checking…' : 'Review order'}</button>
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

	button.link {
		padding: 0;
		border: none;
		background: none;
		color: inherit;
		text-decoration: underline;
		cursor: pointer;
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

	tr.line td {
		border-bottom: none;
	}

	.personalise-row {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
		align-items: center;
	}

	.photo {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}

	.photo img {
		width: 64px;
		height: 64px;
		object-fit: cover;
		border-radius: 4px;
		border: 1px solid #ddd;
	}

	.file-button {
		display: inline-block;
		padding: 0.35rem 0.75rem;
		border: 1px solid #555;
		border-radius: 4px;
		cursor: pointer;
	}

	.file-button:focus-within {
		outline: 2px solid #1a73e8;
		outline-offset: 2px;
	}

	.file-button input {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
	}

	label.text {
		flex: 1;
		min-width: 14rem;
	}

	label.text input {
		width: 100%;
	}

	.line-warning {
		display: block;
		color: #b00020;
		font-size: 0.9rem;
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

	.outcome ul {
		margin: 0.5rem 0;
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
