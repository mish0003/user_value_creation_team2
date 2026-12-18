<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		addressFor,
		chosenDate,
		emptyAddress,
		formatDate,
		formatPrice,
		loadDeliveryDates,
		loadProducts,
		OUT_OF_STOCK_NOTICE,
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
	import { NO_PRODUCTS } from '#lib/webshop/messages.js';
	import Personalisation from '#lib/webshop/Personalisation.svelte';
	import ProductImage from '#lib/webshop/ProductImage.svelte';
	import { productImage } from '#lib/webshop/catalogue.js';
	import { cart } from '#lib/webshop/cart.svelte.js';
	import { displayName, loginUrl } from '#lib/webshop/auth.js';
	import { session } from '#lib/webshop/session.svelte.js';

	let products = $state<Product[]>([]);
	let productsFailed = $state(false);
	let address = $state(emptyAddress());
	let phone = $state('');
	let phone = $state('');
	let requiredDeliveryDate = $state('');
	let promisedDeliveryDate = $state('');
	let earliestRequiredDate = $state('');

	let review = $state<OrderReview | null>(null);
	let placed = $state<{ order: PlacedOrder; lines: OrderReview['lines'] } | null>(null);
	// Not enough stock, found by the web shop when reviewing (US-WS-08) or when confirming (US-WS-09)
	let stockProblem = $state<{ kind: 'shortage' | 'no_longer_available'; shortfalls: Shortfall[] } | null>(null);
	let errorMessage = $state('');
	let isBusy = $state(false);

	const productBySku = $derived(new Map(products.map((p) => [p.sku, p])));
	// US-WS-08: lines asking for more than the warehouse has, checked while the customer edits the order
	const shortfalls = $derived(cartShortfalls(cart.lines, products));
	// The part of stockProblem the customer still has to solve: a product disappears once its quantity fits
	const unsolvedShortfalls = $derived(
		(stockProblem?.shortfalls ?? []).filter(
			(s) => cart.lines.filter((line) => line.sku === s.sku).reduce((sum, line) => sum + line.quantity, 0) > s.available
		)
	);
	const total = $derived(cartTotalCents(cart.lines, products));
	const isBusiness = $derived(session.customer?.customer_type === 'B2B');

	// Ordering has four steps: the products with their photo and text, the delivery details, the check, and the
	// confirmation. The step is in the address (/order?step=delivery), so the Back button of the browser works too.
	// A step that is not possible yet, for example delivery with an empty order, falls back to the one before it.
	type Step = 'products' | 'delivery' | 'check' | 'done';
	const steps: { id: Step; label: string }[] = [
		{ id: 'products', label: 'Products' },
		{ id: 'delivery', label: 'Delivery' },
		{ id: 'check', label: 'Check' },
		{ id: 'done', label: 'Done' }
	];
	const enoughStock = $derived(products.length === 0 || shortfalls.length === 0);
	const canDeliver = $derived(!!session.customer && cart.lines.length > 0 && enoughStock && !productsFailed);
	const step = $derived.by((): Step => {
		if (placed) return 'done';
		const asked = page.url.searchParams.get('step');
		if (!canDeliver || (asked !== 'delivery' && asked !== 'check')) return 'products';
		return asked === 'check' && review ? 'check' : 'delivery';
	});
	const stepIndex = $derived(steps.findIndex((s) => s.id === step));

	// The check shows the order as it was reviewed. Going back can change the order, so it is reviewed again after that.
	$effect(() => {
		if (step === 'products' || step === 'delivery') review = null;
	});

	// Fill in the customer's name and saved address once per logged-in customer
	let prefilledFor = '';
	$effect(() => {
		const customer = session.customer;
		if (customer && customer.email !== prefilledFor) {
			prefilledFor = customer.email;
			address = addressFor(customer);
			phone = '';
			phone = '';
		}
	});

	async function refreshProducts() {
		try {
			products = await loadProducts();
			productsFailed = false;
		} catch {
			productsFailed = true;
		}
	}

	function form(): OrderForm {
		const lines = cart.lines.map((line) => ({
			sku: line.sku,
			quantity: line.quantity,
			photo_file: line.photo_file,
			text: line.text.trim() === '' ? null : line.text
		}));
		return { lines, delivery_address: address, phone, required_delivery_date: requiredDeliveryDate };
		return { lines, delivery_address: address, phone, required_delivery_date: requiredDeliveryDate };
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
			await goto('/order?step=check');
		} else if (outcome.kind === 'shortage') {
			stockProblem = { kind: outcome.kind, shortfalls: outcome.shortfalls };
			await refreshProducts();
			await goto('/order');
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
			stockProblem = { kind: outcome.kind, shortfalls: outcome.shortfalls };
			await refreshProducts();
			await goto('/order');
		} else {
			placed = { order: outcome.order, lines: review?.lines ?? [] };
			cart.clear();
			await goto('/order', { replaceState: true });
		}
	}

	// "I can order up to that amount" (US-WS-08)
	function lowerToAvailable(list: Shortfall[]) {
		cart.lowerToAvailable(list);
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
	<title>Your order | GIFTS-4-U</title>
</svelte:head>

{#snippet lineList(lines: OrderReview['lines'])}
	<ul class="card divide-y divide-line px-6 py-1">
		{#each lines as line (line.line_number)}
			{@const product = productBySku.get(line.sku)}
			<li class="flex gap-4 py-5">
				<ProductImage src={productImage({ name: line.name, image_url: product?.image_url })} alt={line.name} size="thumb" />
				<div class="min-w-0 flex-1">
					<div class="flex flex-wrap items-baseline justify-between gap-x-4">
						<p class="font-semibold">{productLabel(line)}</p>
						<p class="font-semibold">{formatPrice(line.line_total_cents)}</p>
					</div>
					<p class="hint">{line.quantity} × {formatPrice(line.unit_price_cents)}</p>
					<Personalisation photoFile={line.photo_file} text={line.text} />
				</div>
			</li>
		{/each}
	</ul>
{/snippet}

<!-- Where the customer is: edit the order, check it, done -->
<ol class="mb-6 flex flex-wrap items-center gap-2 text-sm text-ink-soft" aria-label="Order steps">
	{#each steps as { id, label }, index (id)}
		<li class="flex items-center gap-2" aria-current={index === stepIndex ? 'step' : undefined}>
			<span class={index === stepIndex ? 'font-semibold text-ink' : ''}>{index + 1}. {label}</span>
			{#if index < steps.length - 1}<span aria-hidden="true">›</span>{/if}
		</li>
	{/each}
</ol>

{#if step === 'done' && placed}
	{@const chosen = chosenDate(placed.order)}
	<!-- US-WS-04: the confirmation lists every order line -->
	<div class="mx-auto max-w-2xl">
		<div class="mb-8 flex items-center gap-5 rounded-card bg-brand p-6 text-white sm:px-8" role="status">
			<span class="grid size-12 shrink-0 place-items-center rounded-full bg-accent text-brand-dark">
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="size-6" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7" /></svg>
			</span>
			<div>
				<h1 class="text-2xl">Your order has been successfully placed</h1>
				<p class="mt-1 text-white/85">
					Thank you{session.customer ? `, ${session.customer.first_name}` : ''}! You can follow your order in
					<a href="/orders" class="font-semibold text-accent underline">My orders</a>.
				</p>
			</div>
		</div>

		<dl class="mb-8 grid gap-4 sm:grid-cols-3">
			<div><dt class="meta">Order number</dt><dd class="mt-0.5 font-semibold">{placed.order.order_number}</dd></div>
			<div><dt class="meta">Expected delivery</dt><dd class="mt-0.5 font-semibold">{formatDate(placed.order.promised_delivery_date)}</dd></div>
			{#if chosen}
				<div><dt class="meta">Your chosen date</dt><dd class="mt-0.5 font-semibold">{formatDate(chosen)}</dd></div>
			{/if}
		</dl>

		{@render lineList(placed.lines)}

		<div class="mt-8 flex flex-wrap justify-center gap-3">
			<a class="btn-primary" href="/orders/{placed.order.order_number}">Follow this order</a>
			<a class="btn-secondary" href="/">Continue shopping</a>
		</div>
	</div>
{:else if step === 'check' && review}
	<!-- US-WS-07: both delivery dates are shown before the customer confirms -->
	<h1 class="mb-8">Check your order</h1>
	<div class="grid items-start gap-8 lg:grid-cols-[1fr_22rem]">
		<section aria-label="Products">
			{@render lineList(review.lines)}
		</section>

		<aside class="card grid gap-5 p-6 lg:sticky lg:top-28">
			<dl class="grid gap-4 text-sm">
				<div>
					<dt class="meta">Deliver to</dt>
					<dd class="mt-1 leading-relaxed">
						{review.delivery_address.recipient_name}<br />
						{review.delivery_address.street} {review.delivery_address.house_number}<br />
						{review.delivery_address.postal_code} {review.delivery_address.city} ({review.delivery_address.country})
					</dd>
				</div>
				<div>
					<dt class="meta">Phone number</dt>
					<dd class="mt-1">{review.phone}</dd>
				</div>
				<div>
					<dt class="meta">Expected delivery</dt>
					<dd class="mt-1">{formatDate(review.promised_delivery_date)} <span class="text-ink-soft">(5 working days)</span></dd>
				</div>
				<div>
					<dt class="meta">Your chosen date</dt>
					<dd class="mt-1">{requiredDeliveryDate ? formatDate(review.required_delivery_date) : 'No preference'}</dd>
				</div>
				<div>
					<dt class="meta">Order type</dt>
					<dd class="mt-1">{review.customer_type === 'B2B' ? 'Business order' : 'Personal order'}</dd>
				</div>
			</dl>

			<p class="flex items-baseline justify-between border-t border-ink/15 pt-4">
				<span class="font-semibold">Total</span>
				<span class="text-2xl font-bold">{formatPrice(review.total_cents)}</span>
			</p>

			{#if errorMessage}
				<p class="notice-error" role="alert">{errorMessage}</p>
			{/if}

			<div class="grid gap-2">
				<button type="button" class="btn-primary py-3" onclick={handleConfirm} disabled={isBusy}>{isBusy ? 'Placing order…' : 'Confirm order'}</button>
				<button type="button" class="btn-secondary" onclick={() => goto('/order?step=delivery')} disabled={isBusy}>Back to delivery</button>
			</div>
		</aside>
	</div>
{:else if step === 'delivery'}
	<h1 class="mb-8">Delivery details</h1>
	<div class="grid items-start gap-8 lg:grid-cols-[1fr_22rem]">
		<form id="order-form" class="card grid gap-6 p-6" onsubmit={handleReview}>
			{#if isBusiness}
				<p class="hint">Ordering for <strong class="text-ink">{session.customer?.company_name}</strong> as {displayName(session.customer!)}.</p>
			{/if}

			<fieldset class="grid gap-4 sm:grid-cols-6">
				<legend class="mb-3 font-semibold">Delivery address</legend>
				<label class="field sm:col-span-6">Name <input class="input" bind:value={address.recipient_name} required /></label>
				<label class="field sm:col-span-4">Street <input class="input" bind:value={address.street} required /></label>
				<label class="field sm:col-span-2">House number <input class="input" bind:value={address.house_number} required /></label>
				<label class="field sm:col-span-2">Postal code <input class="input" bind:value={address.postal_code} required /></label>
				<label class="field sm:col-span-3">City <input class="input" bind:value={address.city} required /></label>
				<label class="field sm:col-span-1">Country <input class="input uppercase" bind:value={address.country} minlength="2" maxlength="2" required aria-describedby="country-hint" /></label>
				<span id="country-hint" class="hint -mt-2 sm:col-span-6">Country as 2 letters, for example NL.</span>
			</fieldset>

			<div class="grid gap-2">
				<label class="field max-w-xs">Phone number <input class="input" type="tel" autocomplete="tel" maxlength="30" bind:value={phone} required aria-describedby="phone-hint" /></label>
				<span id="phone-hint" class="hint">We only use this for questions about your order.</span>
			</div>

			<label class="field max-w-xs">
				Preferred delivery date (optional)
				<!-- US-WS-07: dates before the promised delivery date cannot be chosen -->
				<input class="input" type="date" min={earliestRequiredDate || undefined} bind:value={requiredDeliveryDate} />
			</label>
			{#if promisedDeliveryDate}
				<p class="hint -mt-3">Without a date, you can expect your order on {formatDate(promisedDeliveryDate)} (5 working days).</p>
			{/if}
		</form>

		<aside class="card grid gap-5 p-6 lg:sticky lg:top-28" aria-label="Order summary">
			<h2>Summary</h2>
			<ul class="grid gap-3 text-sm">
				{#each cart.lines as line (line.id)}
					{@const product = productBySku.get(line.sku)}
					<li class="flex justify-between gap-4">
						<span>{line.quantity} × {product ? productLabel(product) : line.sku}</span>
						<span class="font-medium">{product ? formatPrice(product.unit_price_cents * line.quantity) : ''}</span>
					</li>
				{/each}
			</ul>
			<p class="flex items-baseline justify-between border-t border-ink/15 pt-4">
				<span class="font-semibold">Total</span>
				<span class="text-2xl font-bold">{formatPrice(total)}</span>
			</p>

			{#if errorMessage}
				<p class="notice-error" role="alert">{errorMessage}</p>
			{/if}

			<div class="grid gap-2">
				<button type="submit" form="order-form" class="btn-primary py-3" disabled={isBusy}>{isBusy ? 'Checking…' : 'Review order'}</button>
				<a class="btn-secondary" href="/order">Back to products</a>
			</div>
			<p class="hint text-center text-xs">Nothing is reserved until you confirm.</p>
		</aside>
	</div>
{:else}
	<h1 class="mb-8">Your order</h1>

	{#if stockProblem && unsolvedShortfalls.length > 0}
		<!-- US-WS-08 / US-WS-09: show the available quantity, and let the customer order up to that amount -->
		<div class="notice-error mb-6 grid gap-1" role="alert">
			{#each unsolvedShortfalls as shortfall (shortfall.sku)}
				<p>
					{shortfallText(shortfall, products, stockProblem.kind === 'no_longer_available')}
					<button type="button" class="cursor-pointer font-semibold underline" onclick={() => lowerToAvailable([shortfall])}>
						{shortfall.available === 0 ? 'Remove it' : `Change to ${shortfall.available}`}
					</button>
				</p>
			{/each}
		</div>
	{/if}

	{#if cart.lines.length === 0}
		<div class="card px-6 py-16 text-center">
			<h2>Your order is empty</h2>
			<p class="hint mt-2">Choose a gift first. You can add your photo or text to it here.</p>
			<a class="btn-primary mt-6" href="/">Choose gifts</a>
		</div>
	{:else if productsFailed}
		<p class="notice-error" role="alert">{NO_PRODUCTS}</p>
	{:else}
		<div class="grid items-start gap-8 lg:grid-cols-[1fr_22rem]">
			<div class="grid gap-8">
				<section aria-label="Products in your order">
					<ul class="card divide-y divide-line px-6 py-1">
						{#each cart.lines as line (line.id)}
							{@const product = productBySku.get(line.sku)}
							{@const short = shortfalls.find((s) => s.sku === line.sku)}
							{@const name = product ? productLabel(product) : line.sku}
							<li class="py-6">
								<div class="flex gap-4">
									<ProductImage src={productImage(product)} alt={name} size="thumb" />
									<div class="grid min-w-0 flex-1 gap-3 sm:grid-cols-[1fr_auto] sm:items-start">
										<div>
											<p class="font-semibold">{name}</p>
											<p class="hint">{product ? `${formatPrice(product.unit_price_cents)} each` : ''}</p>
											{#if short}
												<p class="field-error mt-1">{short.available === 0 ? OUT_OF_STOCK_NOTICE : `Only ${short.available} left`}</p>
											{/if}
										</div>
										<div class="flex items-center gap-3 sm:justify-end">
											<label>
												<span class="sr-only">Quantity of {name}</span>
												<input
													class="input w-20 text-center"
													type="number"
													min="1"
													step="1"
													value={line.quantity}
													aria-invalid={!!short}
													onchange={(event) => cart.setQuantity(line.id, event.currentTarget.valueAsNumber)}
												/>
											</label>
											<p class="w-24 text-right font-semibold">{product ? formatPrice(product.unit_price_cents * line.quantity) : ''}</p>
										</div>
									</div>
								</div>

								<!-- US-WS-05: a photo and/or a text per order line, optional -->
								<div class="mt-4 grid gap-4 rounded-md bg-surface p-4 md:grid-cols-[auto_1fr] md:items-start">
									<div class="flex flex-wrap items-center gap-3">
										{#if line.photo_file}
											<img src={photoSrc(line.photo_file)} alt="Printed on {name}" class="size-14 rounded-lg object-cover ring-1 ring-line" />
											<div class="grid gap-1">
												<label class="btn-link no-underline hover:underline">
													Replace photo
													<input class="sr-only" type="file" accept="image/jpeg,image/png" onchange={(event) => choosePhoto(line.id, event)} disabled={photoBusy[line.id]} />
												</label>
												<button type="button" class="btn-link justify-self-start text-ink-soft no-underline hover:underline" onclick={() => cart.setPhoto(line.id, null)}>Remove photo</button>
											</div>
										{:else}
											<label class={['btn-secondary bg-white has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-45']}>
												<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" class="size-4" aria-hidden="true">
													<rect x="3" y="4" width="18" height="16" rx="2" /><path d="m21 16-5-5-9 9" />
												</svg>
												{photoBusy[line.id] ? 'Uploading…' : 'Add photo'}
												<input class="sr-only" type="file" accept="image/jpeg,image/png" onchange={(event) => choosePhoto(line.id, event)} disabled={photoBusy[line.id] || !session.customer} />
											</label>
											<span class="hint">{session.customer ? 'JPEG or PNG, at most 10 MB' : 'Log in to add a photo'}</span>
										{/if}
										{#if photoErrors[line.id]}<span class="field-error w-full" role="alert">{photoErrors[line.id]}</span>{/if}
									</div>
									<label class="grid gap-1">
										<span class="sr-only">Text to print on {name}</span>
										<input
											class="input"
											type="text"
											maxlength={MAX_TEXT_LENGTH}
											placeholder="Text to print (optional)"
											value={line.text}
											oninput={(event) => cart.setText(line.id, event.currentTarget.value)}
										/>
										<span class="hint text-right text-xs">{line.text.length}/{MAX_TEXT_LENGTH}</span>
									</label>
								</div>

								<div class="mt-3 flex justify-end">
									<button type="button" class="btn-link text-ink-soft no-underline hover:text-danger hover:underline" onclick={() => cart.remove(line.id)}>Remove</button>
								</div>
							</li>
						{/each}
					</ul>
				</section>
			</div>

			<aside class="card grid gap-5 p-6 lg:sticky lg:top-28" aria-label="Order summary">
				<h2>Summary</h2>
				<dl class="grid gap-2 text-sm">
					<div class="flex justify-between"><dt class="text-ink-soft">Items</dt><dd>{cart.itemCount}</dd></div>
				</dl>
				<p class="flex items-baseline justify-between border-t border-ink/15 pt-4">
					<span class="font-semibold">Total</span>
					<span class="text-2xl font-bold">{formatPrice(total)}</span>
				</p>

				{#if shortfalls.length > 0 && unsolvedShortfalls.length === 0}
					<p class="notice-warning" role="status">
						Not enough stock for some products. Lower the quantity, or
						<button type="button" class="cursor-pointer font-semibold underline" onclick={() => lowerToAvailable(shortfalls)}>change to the available quantity</button>.
					</p>
				{/if}

				{#if !session.customer}
					<!-- US-WS-02: orders can only be placed while logged in -->
					<p class="notice-info">Log in or register to place your order.</p>
					<div class="grid gap-2">
						<a class="btn-primary" href={loginUrl('login', '/order')}>Log in</a>
						<a class="btn-secondary" href="/register">Register</a>
					</div>
				{:else}
					<button
						type="button"
						class="btn-primary py-3"
						onclick={() => goto('/order?step=delivery')}
						disabled={shortfalls.length > 0 || Object.values(photoBusy).some(Boolean)}
					>
						Continue to delivery
					</button>
				{/if}
			</aside>
		</div>
	{/if}
{/if}
