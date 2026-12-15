<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { GATEWAY_URL } from '#lib/api.js';
	import {
		loadPurchaseOrders,
		totalQuantity,
		statusLabel,
		receivedDate,
		REFRESH_INTERVAL_MS,
		dispatchPurchaseOrder,
		resendDispatchNotice,
		applyLoad,
		type LoadOutcome,
		type PurchaseOrder,
		type DispatchOutcome
	} from '#lib/hongkong/purchaseOrders.js';
	import { loadLeadTime } from '#lib/hongkong/settings.js';
	import { summarizePurchaseOrders, countLabel } from '#lib/hongkong/overview.js';
	import { BLANKS, blankForSku, shortfall, skuItems, stockBySku, swatchFor } from '#lib/hongkong/blanks.js';
	import {
		addBlank,
		loadCustomCatalog,
		mergeCatalog,
		removeBlank,
		saveCustomCatalog,
		EMPTY_CATALOG,
		type CustomCatalog,
		type NewBlankInput
	} from '#lib/hongkong/catalog.js';
	import { addProduction, loadProduction, saveProduction, type ExtraProduction } from '#lib/hongkong/production.js';
	import HongKongFlag from '#lib/hongkong/HongKongFlag.svelte';
	import ProduceDialog from '#lib/hongkong/ProduceDialog.svelte';
	import NewBlankDialog from '#lib/hongkong/NewBlankDialog.svelte';

	let purchaseOrders = $state<PurchaseOrder[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');
	// A failed reload after the list was loaded once: the list stays and this notice shows (review of #252)
	let refreshNotice = $state('');
	let hasLoaded = $state(false);

	// The numbers in the red band at the top
	let summary = $derived(summarizePurchaseOrders(purchaseOrders));
	// Extra units made with "Produce more" (demo stock, remembered in this browser)
	let extraProduction = $state<ExtraProduction>({});
	// New sizes and products added with "New product" (demo data, remembered in this browser)
	let customCatalog = $state<CustomCatalog>(EMPTY_CATALOG);
	let catalog = $derived(mergeCatalog(BLANKS, customCatalog));
	let items = $derived(skuItems(catalog));
	// The (demo) stock per SKU: produced, available and on open orders; drives the catalog and the "only … available" hints
	let stock = $derived(stockBySku(purchaseOrders, extraProduction, catalog));
	// Whether the "New product" window is open
	let newBlankOpen = $state(false);
	// The SKU the "Produce more" window is open for; null while it is closed
	let produceSku = $state<string | null>(null);
	// What the last "Produce more" did, next to the catalog heading
	let productionNotice = $state('');
	// The lead time from the settings page (US-HK-08); null when it could not be loaded
	let leadTimeDays = $state<number | null>(null);

	async function refreshPurchaseOrders() {
		let result: LoadOutcome<PurchaseOrder[]>;
		try {
			result = { kind: 'found', data: await loadPurchaseOrders() };
		} catch (error) {
			// Show a clear message instead of an empty page when the API is not running
			result = { kind: 'error', message: error instanceof Error ? error.message : 'Could not load the purchase orders' };
		}
		const next = applyLoad(hasLoaded ? purchaseOrders : null, result);
		purchaseOrders = next.data ?? [];
		errorMessage = next.errorMessage;
		refreshNotice = next.refreshNotice;
		hasLoaded = hasLoaded || result.kind === 'found';
		isLoading = false;
	}

	// The result of the last button click, shown above the table
	let outcome = $state<DispatchOutcome | null>(null);
	// The purchase order whose button is being processed, so it cannot be clicked twice
	let busyPoNumber = $state<string | null>(null);

	// Dispatch or Resend, then reload the list
	async function handle(purchaseOrder: PurchaseOrder, action: typeof dispatchPurchaseOrder) {
		busyPoNumber = purchaseOrder.po_number;
		outcome = await action(purchaseOrder);
		busyPoNumber = null;
		await refreshPurchaseOrders();
	}

	// Open "Produce more" for a SKU, or without one for the first SKU that is short (else the first SKU)
	function openProduce(skuCode?: string) {
		const firstShort = [...stock].find(([, skuStock]) => skuStock.onOpenOrders > skuStock.available)?.[0];
		produceSku = skuCode ?? firstShort ?? items[0]?.variant.sku ?? null;
	}

	function produce(skuCode: string, units: number) {
		extraProduction = addProduction(extraProduction, skuCode, units);
		saveProduction(extraProduction);
		const available = stockBySku(purchaseOrders, extraProduction, catalog).get(skuCode)?.available;
		productionNotice = `Produced ${units} × ${skuCode}. ${available} available now.`;
	}

	// "Reset demo data": the starting stock again, without the added sizes and products
	function resetDemoData() {
		extraProduction = {};
		saveProduction(extraProduction);
		customCatalog = EMPTY_CATALOG;
		saveCustomCatalog(customCatalog);
		productionNotice = 'Demo stock and catalog are back to the start.';
	}

	async function addNewBlank(input: NewBlankInput) {
		const result = addBlank(customCatalog, catalog, input);
		customCatalog = result.custom;
		saveCustomCatalog(customCatalog);
		const item = skuItems(mergeCatalog(BLANKS, customCatalog)).find(({ variant }) => variant.sku === result.sku);
		productionNotice = item
			? `Added ${result.sku}: ${item.blank.name}, ${item.variant.size} · ${item.variant.colour}.`
			: `Added ${result.sku}.`;
		await tick();
		document.getElementById(`sku-${result.sku}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
	}

	// Only sizes and products added on this page can be removed; their extra production goes too
	function removeNewBlank(skuCode: string) {
		customCatalog = removeBlank(customCatalog, skuCode);
		saveCustomCatalog(customCatalog);
		const { [skuCode]: _removed, ...rest } = extraProduction;
		extraProduction = rest;
		saveProduction(extraProduction);
		productionNotice = `Removed ${skuCode} from the catalog.`;
	}

	// Load the list when the page opens, then every few seconds, so new purchase orders from the warehouse appear by themselves
	onMount(() => {
		extraProduction = loadProduction();
		customCatalog = loadCustomCatalog();
		void refreshPurchaseOrders();
		void loadLeadTime().then((result) => {
			if (result.kind === 'found') leadTimeDays = result.setting.lead_time_days;
		});
		const timer = setInterval(refreshPurchaseOrders, REFRESH_INTERVAL_MS);
		return () => clearInterval(timer);
	});
</script>

<svelte:head>
	<title>Hong Kong supplier – purchase orders</title>
</svelte:head>

<div class="page">
	<section class="hero" aria-labelledby="page-heading">
		<HongKongFlag flowerOnly class="hero-flower" />
		<div class="hero-text">
			<p class="eyebrow">Gifts-4-U warehouse</p>
			<h1 id="page-heading">Purchase orders</h1>
			<p>
				Purchase orders from the Gifts-4-U warehouse, newest first. New orders appear by themselves. Open a PO number for
				its lines and shipments.
			</p>
		</div>
		{#if hasLoaded}
			<dl class="stats">
				<div>
					<dt>To dispatch</dt>
					<dd>
						<strong>{summary.toDispatch}</strong>
						<span>{countLabel(summary.toDispatchUnits, 'unit')}</span>
					</dd>
				</div>
				<div>
					<dt>Dispatched</dt>
					<dd>
						<strong>{summary.dispatched}</strong>
						<span>{countLabel(summary.dispatched, 'purchase order')}</span>
					</dd>
				</div>
				<div>
					<dt>Lead time</dt>
					<dd>
						<strong>{leadTimeDays ?? '–'}</strong>
						<span>{leadTimeDays === null ? 'could not be loaded' : `${leadTimeDays === 1 ? 'day' : 'days'} to planned dispatch`}</span>
					</dd>
				</div>
			</dl>
		{/if}
	</section>

	{#if outcome}
		<p class="outcome {outcome.kind}" role="status">{outcome.message}</p>
	{/if}
	{#if refreshNotice}
		<p class="notice" role="status">{refreshNotice}</p>
	{/if}

	<section class="orders" aria-labelledby="orders-heading">
		<div class="section-head">
			<h2 id="orders-heading">All purchase orders</h2>
			<p>The planned dispatch date is the day the order arrived plus the lead time.</p>
		</div>

		{#if isLoading}
			<p class="empty">Loading purchase orders…</p>
		{:else if errorMessage}
			<p class="error">Could not load the purchase orders: {errorMessage}. Is the API gateway running on {GATEWAY_URL}?</p>
		{:else if purchaseOrders.length === 0}
			<p class="empty">There are no purchase orders yet.</p>
		{:else}
			<div class="table-scroll">
				<table>
					<thead>
						<tr>
							<th scope="col">PO number</th>
							<th scope="col">Received</th>
							<th scope="col">Lines (SKU × quantity)</th>
							<th scope="col" class="number">Total</th>
							<th scope="col">Planned dispatch</th>
							<th scope="col">Status</th>
							<th scope="col">ETA warehouse</th>
							<th scope="col"><span class="visually-hidden">Actions</span></th>
						</tr>
					</thead>
					<tbody>
						{#each purchaseOrders as purchaseOrder (purchaseOrder.po_number)}
							<tr>
								<th scope="row">
									<a class="po-number" href="/purchase-orders/{purchaseOrder.po_number}">{purchaseOrder.po_number}</a>
								</th>
								<td class="date">{receivedDate(purchaseOrder)}</td>
								<td>
									<ul class="lines">
										{#each purchaseOrder.lines as line (line.line_number)}
											{@const blank = blankForSku(line.sku, catalog)}
											{@const missing = purchaseOrder.status === 'received' ? shortfall(stock, line.sku, line.quantity) : 0}
											<li>
												{#if blank?.image}<img src={blank.image} alt="" width="40" height="30" />{/if}
												<span class="line-text">
													<span><code>{line.sku}</code> × {line.quantity}</span>
													{#if missing}
														<span class="line-short">
															Only {line.quantity - missing} available
															<button type="button" class="link-button" onclick={() => openProduce(line.sku)}>
																Produce more<span class="visually-hidden"> {line.sku}</span>
															</button>
														</span>
													{:else if blank}
														<span class="line-name">{blank.name}</span>
													{/if}
												</span>
											</li>
										{/each}
									</ul>
								</td>
								<td class="number total">{totalQuantity(purchaseOrder)}</td>
								<td class="date">{purchaseOrder.planned_dispatch_date}</td>
								<td><span class="status {purchaseOrder.status}">{statusLabel(purchaseOrder.status)}</span></td>
								<td class="date">{purchaseOrder.eta ?? '–'}</td>
								<td>
									<div class="actions">
										{#if purchaseOrder.status === 'received'}
											<button
												onclick={() => handle(purchaseOrder, dispatchPurchaseOrder)}
												disabled={busyPoNumber !== null}
											>
												{busyPoNumber === purchaseOrder.po_number ? 'Dispatching…' : 'Dispatch'}
											</button>
											<!-- US-HK-11: demo of a dispatch with fewer units than ordered -->
											<a class="hk-button secondary" href="/purchase-orders/{purchaseOrder.po_number}/dispatch">Dispatch fewer…</a>
										{:else if purchaseOrder.dispatch_notice_sent === false}
											<button
												onclick={() => handle(purchaseOrder, resendDispatchNotice)}
												disabled={busyPoNumber !== null}
												title="The control tower did not get the dispatch notice yet"
											>
												{busyPoNumber === purchaseOrder.po_number ? 'Sending…' : 'Resend'}
											</button>
										{/if}
									</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	<!-- The catalog: the blank products the supplier makes, with the (demo) stock per SKU -->
	<section class="blanks" aria-labelledby="blanks-heading">
		<div class="section-head">
			<h2 id="blanks-heading">Our catalog <small>{catalog.length} products · {items.length} SKUs</small></h2>
			<div class="catalog-actions">
				<p class="production-notice" role="status">{productionNotice}</p>
				<button type="button" class="hk-button secondary" onclick={() => (newBlankOpen = true)}>+ New product</button>
				<button type="button" class="hk-button secondary" onclick={() => openProduce()}>Produce more</button>
			</div>
		</div>
		<ul class="sku-grid">
			{#each items as { blank, variant } (variant.sku)}
				{@const sku = stock.get(variant.sku)}
				{#if sku}
					{@const short = Math.max(0, sku.onOpenOrders - sku.available)}
					{@const swatch = swatchFor(variant.colour)}
					{@const image = variant.image ?? blank.image}
					<li id="sku-{variant.sku}" class="sku-card" class:short={short > 0}>
						<div class="photo">
							{#if image}
								<img
									src={image}
									alt=""
									width="1200"
									height="800"
									loading="lazy"
									class:brown={variant.colour === 'Brown' && !variant.image}
								/>
							{:else}
								<!-- A new product has no photo yet -->
								<div class="no-photo" aria-hidden="true"><span>{blank.name}</span></div>
							{/if}
							{#if variant.custom}
								<button type="button" class="remove-button" onclick={() => removeNewBlank(variant.sku)}>
									Remove<span class="visually-hidden"> {variant.sku} from the catalog</span>
								</button>
							{/if}
							{#if short > 0}
								<span class="pill pill-short">{short} short</span>
							{:else if sku.available === 0}
								<span class="pill pill-out">Out of stock</span>
							{:else}
								<span class="pill pill-ok">In stock</span>
							{/if}
						</div>
						<div class="sku-body">
							<h3>{blank.name}{#if variant.custom}<span class="new-tag">New</span>{/if}</h3>
							<p class="sku-line">
								<code>{variant.sku}</code>
								<span class="variant">
									{#if swatch}<span class="swatch" style="background: {swatch}" aria-hidden="true"></span>{/if}
									{variant.size} · {variant.colour}
								</span>
							</p>
							<dl class="numbers">
								<div>
									<dt>Produced</dt>
									<dd>{sku.produced}</dd>
								</div>
								<div>
									<dt>Available</dt>
									<dd class="available">{sku.available}</dd>
								</div>
								<div>
									<dt>On order</dt>
									<dd>{sku.onOpenOrders}</dd>
								</div>
							</dl>
							<div class="bar" aria-hidden="true">
								<span style="width: {sku.produced ? (sku.available / sku.produced) * 100 : 0}%"></span>
							</div>
							<button
								type="button"
								class="produce-button {short > 0 ? '' : 'hk-button secondary'}"
								onclick={() => openProduce(variant.sku)}
							>
								Produce more<span class="visually-hidden"> {variant.sku}</span>
							</button>
						</div>
					</li>
				{/if}
			{/each}
		</ul>
	</section>
</div>

<ProduceDialog
	sku={produceSku}
	{items}
	{stock}
	onproduce={produce}
	onclose={() => (produceSku = null)}
	onreset={resetDemoData}
/>

<NewBlankDialog open={newBlankOpen} {catalog} onadd={addNewBlank} onclose={() => (newBlankOpen = false)} />

<style>
	/* The red band at the top: page title, a faint bauhinia, and the numbers that matter today */
	.hero {
		position: relative;
		display: grid;
		grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
		gap: 1.5rem 2.5rem;
		align-items: center;
		overflow: hidden;
		padding: 1.9rem 2.1rem;
		border-radius: 14px;
		background: linear-gradient(115deg, #9e0b24 0%, #c8102e 70%);
		color: #fff;
		box-shadow: var(--hk-shadow);
	}

	.hero :global(.hero-flower) {
		position: absolute;
		top: -70px;
		right: -60px;
		width: 340px;
		height: 340px;
		opacity: 0.1;
		pointer-events: none;
	}

	.hero-text {
		position: relative;
	}

	.hero-text p {
		max-width: 46ch;
		margin: 0;
		color: #fff2f0;
	}

	.hero .eyebrow {
		margin-bottom: 0.35rem;
		color: #ffe4a3;
		font-size: 12.5px;
		font-weight: 700;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}

	.stats {
		position: relative;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.75rem;
		margin: 0;
	}

	.stats div {
		padding: 0.9rem 1rem;
		border-radius: 10px;
		background: #fff;
		color: var(--hk-ink);
		box-shadow: 0 2px 10px rgb(0 0 0 / 0.12);
	}

	.stats dt {
		color: var(--hk-muted);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.stats dd {
		display: grid;
		margin: 0.15rem 0 0;
	}

	.stats strong {
		color: var(--hk-red);
		font-size: 30px;
		line-height: 1.15;
		font-variant-numeric: tabular-nums;
	}

	.stats dd span {
		color: var(--hk-muted);
		font-size: 13px;
	}

	.outcome,
	.notice {
		margin: 1.25rem 0 0;
	}

	.section-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.25rem 1.5rem;
		margin: 2rem 0 0.85rem;
	}

	.section-head h2 {
		margin: 0;
	}

	.section-head p {
		margin: 0;
		color: var(--hk-muted);
		font-size: 14px;
	}

	.table-scroll {
		overflow-x: auto;
		border-radius: var(--hk-radius);
	}

	table {
		width: 100%;
	}

	th {
		text-align: left;
	}

	tbody th {
		font-weight: 400;
	}

	.number {
		text-align: right;
	}

	.date {
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}

	.total {
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.po-number {
		font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
		font-size: 13px;
		font-weight: 700;
		white-space: nowrap;
	}

	.lines {
		display: grid;
		gap: 0.5rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.lines li {
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}

	.lines img {
		flex: none;
		width: 40px;
		height: 30px;
		object-fit: cover;
		border: 1px solid var(--hk-line);
		border-radius: 5px;
	}

	.line-text {
		display: grid;
		line-height: 1.3;
	}

	.line-text > span:first-child {
		white-space: nowrap;
	}

	code {
		font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
		font-size: 12.5px;
		font-weight: 600;
	}

	.line-name {
		color: var(--hk-muted);
		font-size: 12.5px;
	}

	/* Dispatch and Dispatch fewer… stacked, the same width */
	.actions {
		display: grid;
		gap: 0.4rem;
		justify-content: end;
		grid-template-columns: minmax(8.5rem, max-content);
	}

	/* Amber: still to dispatch. Green: dispatched. The label says the same in words. */
	.status {
		background: #f1ece6;
		color: var(--hk-ink);
	}

	.status.received,
	.status.partially_dispatched {
		background: #fff1d6;
		color: #7a4500;
	}

	.status.dispatched {
		background: #e3f3e7;
		color: #1b5e30;
	}

	.empty {
		padding: 1.25rem;
		border: 1px dashed var(--hk-line);
		border-radius: var(--hk-radius);
		background: #fff;
		color: var(--hk-muted);
	}

	.error {
		color: #b00020;
	}

	/* A failed reload: small amber notice above the list that stays on screen (review of #252) */
	.notice {
		background: #fff1d6;
		color: #7a4500;
	}

	.outcome.success {
		background: #e3f3e7;
		color: #1b5e30;
	}

	.outcome.warning {
		background: #fff1d6;
		color: #7a4500;
	}

	.outcome.error {
		background: #fdecef;
		color: #b00020;
	}

	/* The catalog: one card per SKU, all the same height, the button at the bottom */
	.sku-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
		gap: 1rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.sku-card {
		display: flex;
		flex-direction: column;
		overflow: hidden;
		border: 1px solid var(--hk-line);
		border-radius: 12px;
		background: #fff;
		box-shadow: var(--hk-shadow);
		transition:
			box-shadow 0.15s,
			transform 0.15s;
	}

	.sku-card:hover {
		box-shadow: 0 6px 22px rgb(34 27 23 / 0.1);
		transform: translateY(-2px);
	}

	.sku-card.short {
		border-color: #e9b45c;
	}

	.photo {
		position: relative;
		border-bottom: 3px solid var(--hk-red);
	}

	.photo img {
		display: block;
		width: 100%;
		height: auto;
		aspect-ratio: 4 / 3;
		object-fit: cover;
	}

	/* Both stuffed animals share one photo; the brown one gets a warmer, darker tint */
	.photo img.brown {
		filter: sepia(0.55) saturate(1.5) brightness(0.82);
	}

	/* Stock state on the photo: green in stock, amber short, grey out of stock */
	.pill {
		position: absolute;
		top: 0.65rem;
		left: 0.65rem;
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.2rem 0.6rem;
		border-radius: 999px;
		background: #fff;
		box-shadow: 0 1px 4px rgb(0 0 0 / 0.15);
		font-size: 12px;
		font-weight: 700;
	}

	.pill::before {
		content: '';
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: currentColor;
	}

	.pill-ok {
		color: #1b5e30;
	}

	.pill-short {
		background: #fff1d6;
		color: #7a4500;
	}

	.pill-out {
		color: var(--hk-muted);
	}

	.sku-body {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: 0.6rem;
		padding: 0.9rem 1rem 1rem;
	}

	.sku-body h3 {
		margin: 0;
		font-size: 17px;
	}

	.sku-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.6rem;
		margin: -0.35rem 0 0;
		color: var(--hk-muted);
		font-size: 13px;
	}

	.variant {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
	}

	.swatch {
		width: 0.75rem;
		height: 0.75rem;
		border: 1px solid rgb(0 0 0 / 0.25);
		border-radius: 50%;
	}

	.numbers {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.4rem;
		margin: 0;
		padding: 0.6rem 0.7rem;
		border-radius: 8px;
		background: var(--hk-page);
	}

	.numbers dt {
		color: var(--hk-muted);
		font-size: 10.5px;
		font-weight: 700;
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.numbers dd {
		margin: 0;
		font-size: 18px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.numbers .available {
		color: #1b5e30;
	}

	.short .numbers {
		background: #fff8ea;
	}

	.short .numbers .available {
		color: #7a4500;
	}

	.bar {
		height: 6px;
		overflow: hidden;
		border-radius: 999px;
		background: var(--hk-line);
	}

	.bar span {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: #2f8a4c;
	}

	.short .bar span {
		background: #d58a12;
	}

	.catalog-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
	}

	.section-head h2 small {
		margin-left: 0.4rem;
		color: var(--hk-muted);
		font-size: 14px;
		font-weight: 500;
	}

	.section-head .production-notice {
		color: #1b5e30;
		font-weight: 600;
	}

	/* A new product without a photo: its name on a warm panel, the same size as a photo */
	.no-photo {
		display: grid;
		place-items: center;
		aspect-ratio: 4 / 3;
		padding: 1rem;
		background: linear-gradient(135deg, var(--hk-cream), var(--hk-red-soft));
		color: var(--hk-red);
		font-size: 22px;
		font-weight: 800;
		text-align: center;
	}

	.new-tag {
		margin-left: 0.5rem;
		padding: 0.1rem 0.5rem;
		vertical-align: 2px;
		border-radius: 999px;
		background: var(--hk-red);
		color: #fff;
		font-size: 11.5px;
		font-weight: 700;
		letter-spacing: 0.04em;
	}

	/* Only on added SKUs: a small white button on the photo, so every card keeps the same layout */
	.photo .remove-button {
		position: absolute;
		top: 0.6rem;
		right: 0.6rem;
		padding: 0.2rem 0.6rem;
		border-color: transparent;
		border-radius: 999px;
		background: #fff;
		color: var(--hk-ink);
		box-shadow: 0 1px 4px rgb(0 0 0 / 0.15);
		font-size: 12px;
		font-weight: 700;
	}

	.photo .remove-button:hover:not(:disabled) {
		border-color: transparent;
		background: var(--hk-red-soft);
		color: var(--hk-red-dark);
	}

	/* The button at the bottom of a SKU card: red when the SKU is short, quiet otherwise */
	.sku-body .produce-button {
		width: 100%;
		margin-top: auto;
	}

	/* "Produce more" inside the "Only … available" hint of an order line */
	.line-short .link-button {
		display: inline;
		padding: 0;
		border: 0;
		background: none;
		color: var(--hk-red);
		font-size: inherit;
		font-weight: 700;
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.line-short .link-button:hover:not(:disabled) {
		background: none;
		color: var(--hk-red-dark);
	}

	.line-short {
		display: flex;
		flex-wrap: wrap;
		gap: 0 0.4rem;
	}

	.line-short {
		color: #7a4500;
		font-size: 12.5px;
		font-weight: 650;
	}

	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}

	@media (max-width: 860px) {
		.hero {
			grid-template-columns: 1fr;
			padding: 1.5rem;
		}
	}

	@media (max-width: 520px) {
		.stats {
			grid-template-columns: 1fr;
		}
	}
</style>
