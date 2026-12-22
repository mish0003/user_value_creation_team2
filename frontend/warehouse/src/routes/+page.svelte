<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { GATEWAY_URL } from '#lib/api.js';
	import {
		loadStock,
		loadOrders,
		sendToPrint,
		releaseReservation,
		correctStock,
		replaceStockRow,
		canSendToPrint,
		canRelease,
		pickConfirmationText,
		formatPrice,
		stockStatusLabel,
		lowStockAlertText,
		orderStatusLabel,
		type StockRow,
		type OrderReservations,
		type Reservation,
		type SentToPrintOutcome
	} from '#lib/warehouse/stock.js';
	import {
		loadOpenPurchaseOrders,
		purchaseOrderLabel,
		receiptLinesFor,
		receiptLinesError,
		createPurchaseOrder,
		orderQuantityError,
		receiveGoods,
		type PurchaseOrder,
		type ReceiptLine
	} from '#lib/warehouse/goodsReceipt.js';
	import { changedStockCells, loadOperatorName, matchesStockSearch, saveOperatorName } from '#lib/warehouse/ui.js';
	import Toast from '#lib/warehouse/Toast.svelte';
	import ConfirmAction from '#lib/warehouse/ConfirmAction.svelte';

	let stock = $state<StockRow[]>([]);
	let orders = $state<OrderReservations[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

	// The warehouse has no login: the name is saved with the stock movement (operator_id)
	let operatorName = $state('');
	// The result of the last button click, shown as a toast at the bottom right until it is closed
	let outcome = $state<SentToPrintOutcome | null>(null);

	// The page shows one section at a time; the address (#orders, #stock, ...) decides which one
	const sections = [
		{ id: 'orders', label: 'Orders' },
		{ id: 'stock', label: 'Stock' },
		{ id: 'goods-receipt', label: 'Goods receipt' }
	] as const;
	type SectionId = (typeof sections)[number]['id'];
	let section = $state<SectionId>('orders');

	function showSectionFromAddress() {
		section = sections.find((item) => `#${item.id}` === location.hash)?.id ?? 'orders';
	}

	// Orders: the ones that still need picking, and the ones that are done (sent to print or released)
	let ordersToPick = $derived(orders.filter(canSendToPrint));
	let ordersDone = $derived(orders.filter((order) => !canSendToPrint(order)));
	// The one order that is opened below its row: to edit its lines, or to confirm Sent to print
	let openOrder = $state<{ orderNumber: string; mode: 'edit' | 'confirm' } | null>(null);
	let confirmPrintButton = $state<HTMLButtonElement | null>(null);

	function toggleEdit(order: OrderReservations) {
		const isOpen = openOrder?.orderNumber === order.order_number && openOrder.mode === 'edit';
		openOrder = isOpen ? null : { orderNumber: order.order_number, mode: 'edit' };
	}

	async function askSendToPrint(order: OrderReservations) {
		openOrder = { orderNumber: order.order_number, mode: 'confirm' };
		await tick();
		confirmPrintButton?.focus();
	}

	async function closeOrder(orderNumber: string) {
		openOrder = null;
		await focusOrder(orderNumber);
	}

	// A released line is no longer part of the order, so it is not listed as an item to pick.
	// Only an order that is released completely still shows its lines.
	function shownLines(order: OrderReservations): Reservation[] {
		const active = order.lines.filter((line) => line.status !== 'released');
		return active.length > 0 ? active : order.lines;
	}

	// "Mug, L, White" for a SKU, from the stock table; empty when the SKU is not in the stock
	function productText(sku: string): string {
		const row = stock.find((item) => item.sku === sku);
		return row ? [row.name, row.size, row.colour].filter(Boolean).join(', ') : '';
	}

	// Stock table: only the SKUs below their reorder point, when the toggle is on
	let onlyBelowReorderPoint = $state(false);
	// Stock search (S3-15): part of the SKU or name, so a product is found without scrolling
	let stockSearch = $state('');
	let shownStock = $derived(
		stock.filter((row) => (!onlyBelowReorderPoint || row.below_reorder_point) && matchesStockSearch(row, stockSearch))
	);
	// The stock cells whose number just changed ("SKU:field"), so they light up for about a second
	let flashing = $state<Record<string, boolean>>({});
	let correctionQuantityInput = $state<HTMLInputElement | null>(null);
	// The order whose button is being processed, so it cannot be clicked twice
	let busyOrderNumber = $state<string | null>(null);
	// The reservation line whose Release button is being processed
	let busyReservationRef = $state<string | null>(null);

	// Stock correction form (US-WH-15): the SKU and the counted quantity on hand in Middelburg
	let correctionSku = $state('');
	let correctionQuantity = $state<number | null>(null);
	let isCorrecting = $state(false);
	// Only SKUs on the product list can be corrected, like they are the only ones that can be reserved

	// Purchase order by hand (S3-12): the SKU whose Order form is open and how many to order from Hong Kong
	let orderSku = $state('');
	let orderQuantity = $state<number | null>(null);
	let isOrdering = $state(false);
	let orderQuantityInput = $state<HTMLInputElement | null>(null);

	// Goods receipt form (US-WH-09): the open purchase orders to Hong Kong and the quantities that arrived
	let purchaseOrders = $state<PurchaseOrder[]>([]);
	let receiptPoNumber = $state('');
	let receiptLines = $state<ReceiptLine[]>([]);
	let isReceiving = $state(false);

	// Lights up the cells whose number changed; the highlight fades by itself after about a second
	function highlightChanges(before: StockRow[], after: StockRow[]) {
		const keys = changedStockCells(before, after);
		if (keys.length === 0) return;
		flashing = { ...flashing, ...Object.fromEntries(keys.map((key) => [key, true])) };
		setTimeout(() => {
			const next = { ...flashing };
			for (const key of keys) delete next[key];
			flashing = next;
		}, 1200);
	}

	async function refresh() {
		try {
			const [newStock, newOrders, newPurchaseOrders] = await Promise.all([loadStock(), loadOrders(), loadOpenPurchaseOrders()]);
			highlightChanges(stock, newStock);
			[stock, orders, purchaseOrders] = [newStock, newOrders, newPurchaseOrders];
			errorMessage = '';
		} catch (error) {
			// Show a clear message instead of an empty page when the API is not running
			errorMessage = error instanceof Error ? error.message : 'Could not load the warehouse';
		} finally {
			isLoading = false;
		}
	}

	// "Sent to print" (US-WH-10): after the confirm on the button (pickConfirmationText), picks the blanks, books DHL
	// to bring them to printing, tells the control tower and reloads both tables, so the lower stock shows right away
	async function handleSendToPrint(order: OrderReservations) {
		openOrder = null;
		busyOrderNumber = order.order_number;
		await focusOrder(order.order_number);
		outcome = await sendToPrint(order.order_number, operatorName);
		busyOrderNumber = null;
		await refresh();
		// The picked order moves down the list, so the focus goes to the next order to pick instead of following it
		await focusOrder(orders.find(canSendToPrint)?.order_number);
	}

	// After Sent to print or Release the button is busy and then disappears, so the keyboard focus goes to an
	// order row instead, or to the Orders heading when there is no such order
	async function focusOrder(orderNumber: string | undefined) {
		await tick();
		const row = orderNumber ? document.getElementById(`order-row-${orderNumber}`) : null;
		(row ?? document.getElementById('orders-heading'))?.focus();
	}

	// The question asked on the Release button before a line is released (it cannot be undone)
	function releaseConfirmationText(line: Reservation): string {
		return `Release ${line.reservation_ref} (${line.quantity} × ${line.sku} for ${line.order_number})? The stock becomes available for other orders again.`;
	}

	// "Release" (US-WH-06): after the confirm on the button, gives the stock of one reserved line back, then reloads
	// both tables, so the higher available stock shows right away
	async function handleRelease(line: Reservation) {
		busyReservationRef = line.reservation_ref;
		await focusOrder(line.order_number);
		outcome = await releaseReservation(line);
		busyReservationRef = null;
		await refresh();
		await focusOrder(line.order_number);
	}

	// "Save correction" (US-WH-15): sets the stock on hand of one SKU. The corrected row from the answer replaces
	// the old one straight away, so the overview shows the new quantity immediately; then both tables reload.
	async function handleCorrection(event: SubmitEvent) {
		event.preventDefault();
		if (!correctionSku) {
			outcome = { kind: 'error', message: 'Choose the SKU to correct.' };
			return;
		}
		if (correctionQuantity === null || !Number.isInteger(correctionQuantity) || correctionQuantity < 0) {
			outcome = { kind: 'error', message: 'The corrected quantity must be a whole number of 0 or more.' };
			return;
		}

		isCorrecting = true;
		const result = await correctStock(correctionSku, correctionQuantity, operatorName);
		isCorrecting = false;
		outcome = result.outcome;
		if (result.row) {
			const corrected = replaceStockRow(stock, result.row);
			highlightChanges(stock, corrected);
			stock = corrected;
			await closeCorrection();
		}
		await refresh();
	}

	// "Correct" on a stock row: opens the correction form under that row and puts the cursor in the quantity field.
	// Pressing it again (it then reads "Close") closes the form.
	async function toggleCorrection(row: StockRow) {
		correctionQuantity = null;
		if (correctionSku === row.sku) {
			await closeCorrection();
			return;
		}
		orderSku = ''; // one form at a time
		correctionSku = row.sku;
		await tick();
		correctionQuantityInput?.focus();
	}

	async function closeCorrection() {
		const sku = correctionSku;
		correctionSku = '';
		correctionQuantity = null;
		await tick();
		document.getElementById(`correct-${sku}`)?.focus();
	}

	// "Order" on a stock row (S3-12): opens the purchase order form under that row, filled in with the SKU's reorder
	// quantity, and puts the cursor in the quantity field. Pressing it again (it then reads "Close") closes the form.
	async function toggleOrderForm(row: StockRow) {
		if (orderSku === row.sku) {
			await closeOrderForm();
			return;
		}
		correctionSku = ''; // one form at a time
		correctionQuantity = null;
		orderSku = row.sku;
		orderQuantity = row.reorder_quantity;
		await tick();
		orderQuantityInput?.select();
	}

	async function closeOrderForm() {
		const sku = orderSku;
		orderSku = '';
		orderQuantity = null;
		await tick();
		document.getElementById(`order-${sku}`)?.focus();
	}

	// "Send to Hong Kong": saves the purchase order and sends it to Hong Kong, then reloads the tables,
	// so the stock in Hong Kong goes up and the purchase order shows under Goods receipt
	async function handlePurchaseOrder(event: SubmitEvent) {
		event.preventDefault();
		const error = orderQuantityError(orderQuantity);
		if (error || orderQuantity === null) {
			outcome = { kind: 'error', message: error ?? 'Enter the quantity to order.' };
			return;
		}

		isOrdering = true;
		outcome = await createPurchaseOrder(orderSku, orderQuantity);
		isOrdering = false;
		if (outcome.kind !== 'error') await closeOrderForm();
		await refresh();
	}

	// The operator name is remembered in this browser (there is no login in the warehouse)
	function rememberOperator() {
		saveOperatorName(operatorName.trim());
	}

	// Choosing a purchase order fills in its lines with the ordered quantity
	function choosePurchaseOrder() {
		const order = purchaseOrders.find((po) => po.po_number === receiptPoNumber);
		receiptLines = order ? receiptLinesFor(order) : [];
	}

	// "Register receipt" (US-WH-09): adds what arrived to the stock in Middelburg and tells the control tower,
	// then reloads the tables, so the higher stock shows right away and the purchase order leaves the list
	async function handleReceipt(event: SubmitEvent) {
		event.preventDefault();
		if (!receiptPoNumber) {
			outcome = { kind: 'error', message: 'Choose the purchase order that arrived.' };
			return;
		}
		const error = receiptLinesError(receiptLines);
		if (error) {
			outcome = { kind: 'error', message: error };
			return;
		}

		isReceiving = true;
		outcome = await receiveGoods(receiptPoNumber, receiptLines, operatorName);
		isReceiving = false;
		if (outcome.kind !== 'error') {
			receiptPoNumber = '';
			receiptLines = [];
		}
		await refresh();
	}

	// Load when the page opens, and every 5 seconds, so new web shop orders appear by themselves
	onMount(() => {
		showSectionFromAddress();
		operatorName = loadOperatorName();
		refresh();
		const timer = setInterval(refresh, 5000);
		return () => clearInterval(timer);
	});
</script>
<svelte:window onhashchange={showSectionFromAddress} />

<svelte:head>
	<title>{sections.find((item) => item.id === section)?.label} | Warehouse Middelburg</title>
</svelte:head>

<a href="#{section}" class="btn-secondary sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50">Skip to content</a>

<Toast {outcome} onclose={() => (outcome = null)} />

<header class="bg-accent text-white">
	<div class="mx-auto flex max-w-6xl flex-wrap items-center gap-x-8 gap-y-2 px-5 pt-3">
		<h1 class="pb-3">Warehouse Middelburg</h1>
		<nav aria-label="Sections" class="order-last w-full self-end sm:order-none sm:w-auto">
			<ul class="flex flex-wrap gap-1">
				{#each sections as item (item.id)}
					<li>
						<a
							href="#{item.id}"
							aria-current={section === item.id ? 'page' : undefined}
							class="inline-block rounded-t px-3.5 pt-2 pb-3 text-sm hover:no-underline focus-visible:outline-white {section === item.id
								? 'bg-page text-ink hover:text-ink'
								: 'text-white hover:bg-accent-dark hover:text-white'}"
						>
							{item.label}
						</a>
					</li>
				{/each}
			</ul>
		</nav>
		<label class="ml-auto flex items-center gap-2 pb-3 text-sm">
			Operator
			<input
				class="input w-44 border-white"
				bind:value={operatorName}
				onchange={rememberOperator}
				maxlength="100"
				placeholder="Your name"
				aria-describedby="operator-hint"
			/>
			<span id="operator-hint" class="sr-only">Saved with every stock change you make</span>
		</label>
	</div>
</header>

<main class="mx-auto grid max-w-6xl gap-8 px-5 py-6">
	{#if section === 'orders'}
		<!-- Orders (US-WH-13, US-WH-10, US-WH-06) -->
		{#snippet orderLines(order: OrderReservations)}
			<ul class="grid gap-1">
				{#each shownLines(order) as line (line.reservation_ref)}
					<li class="grid grid-cols-[2.5rem_5.5rem_1fr] items-baseline gap-x-3">
						<span class="num text-base font-semibold">{line.quantity}</span>
						<span class="font-semibold">{line.sku}</span>
						<span class="text-ink-soft">{productText(line.sku)}</span>
					</li>
				{/each}
			</ul>
		{/snippet}

		<section id="orders" aria-labelledby="orders-heading" class="grid gap-6">
			<div class="flex flex-wrap items-start justify-between gap-x-12 gap-y-4">
				<h2 id="orders-heading" tabindex="-1">Orders to pick{isLoading || errorMessage ? '' : ` (${ordersToPick.length})`}</h2>
				<dl class="grid max-w-2xl grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm" aria-label="What the buttons do">
					<dt class="flex items-baseline gap-2 font-semibold">
						<span class="size-3 translate-y-px rounded-xs bg-accent" aria-hidden="true"></span>Sent to print
					</dt>
					<dd>Takes the items out of stock, books DHL to bring them to Printing and updates the control tower. Cannot be undone.</dd>
					<dt class="flex items-baseline gap-2 font-semibold">
						<span class="size-3 translate-y-px rounded-xs border border-line-strong bg-white" aria-hidden="true"></span>Edit
					</dt>
					<dd>Opens the order so you can release a line. A released line goes back to available stock.</dd>
				</dl>
			</div>

			{#if isLoading}
				<p aria-busy="true">Loading orders…</p>
			{:else if errorMessage}
				<p class="notice-error" role="alert">
					Could not load the warehouse: {errorMessage}. Is the API gateway running on {GATEWAY_URL}?
				</p>
			{:else}
				{#if ordersToPick.length === 0}
					<p class="notice-info">Every order is picked. New web shop orders appear here by themselves.</p>
				{:else}
					<div class="card overflow-x-auto">
						<table class="w-full min-w-2xl border-collapse text-sm">
							<caption class="sr-only">Orders to pick, oldest first</caption>
							<thead class="text-left">
								<tr class="border-b border-line-strong">
									<th scope="col" class="w-44 px-4 py-2 font-semibold">Order</th>
									<th scope="col" class="px-4 py-2 font-semibold">Items</th>
									<th scope="col" class="w-60 px-4 py-2"><span class="sr-only">Actions</span></th>
								</tr>
							</thead>
							{#each ordersToPick as order (order.order_number)}
								{@const mode = openOrder?.orderNumber === order.order_number ? openOrder.mode : null}
								{@const isBusy = busyOrderNumber === order.order_number}
								<tbody class="border-b border-line last:border-b-0 {mode ? 'bg-surface' : ''}">
									<tr id="order-row-{order.order_number}" tabindex="-1" class="align-top">
										<th scope="row" class="px-4 py-3 text-left font-semibold whitespace-nowrap tabular-nums">{order.order_number}</th>
										<td class="px-4 py-2.5">{@render orderLines(order)}</td>
										<td class="px-4 py-2">
											<div class="flex justify-end gap-2">
												<button
													type="button"
													class="btn-secondary"
													aria-expanded={mode === 'edit'}
													aria-label="{mode === 'edit' ? 'Close' : 'Edit'} {order.order_number}"
													disabled={isBusy}
													onclick={() => toggleEdit(order)}
												>
													{mode === 'edit' ? 'Close' : 'Edit'}
												</button>
												<button
													type="button"
													class="btn-primary"
													aria-label="Sent to print, {order.order_number}"
													disabled={isBusy || mode === 'confirm'}
													onclick={() => askSendToPrint(order)}
												>
													{isBusy ? 'Sending…' : 'Sent to print'}
												</button>
											</div>
										</td>
									</tr>
									{#if mode === 'confirm'}
										<tr>
											<td colspan="3" class="px-4 pb-3">
												<div class="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3" role="group" aria-label="Confirm Sent to print">
													<p class="max-w-xl">{pickConfirmationText(order)}</p>
													<div class="flex gap-2">
														<button
															type="button"
															class="btn-secondary"
															onclick={() => closeOrder(order.order_number)}
															onkeydown={(event) => event.key === 'Escape' && closeOrder(order.order_number)}
														>
															Cancel
														</button>
														<button
															type="button"
															class="btn-primary"
															bind:this={confirmPrintButton}
															onclick={() => handleSendToPrint(order)}
															onkeydown={(event) => event.key === 'Escape' && closeOrder(order.order_number)}
														>
															Confirm sent to print
														</button>
													</div>
												</div>
											</td>
										</tr>
									{:else if mode === 'edit'}
										<tr>
											<td colspan="3" class="px-4 pb-3">
												<ul class="grid gap-2 border-t border-line pt-3">
													{#each order.lines as line (line.reservation_ref)}
														<li class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
															<span>Line {line.line_number}: {line.quantity} × {line.sku}, reservation {line.reservation_ref}</span>
															{#if canRelease(line)}
																<ConfirmAction
																	variant="quiet"
																	label="Release"
																	confirmLabel="Confirm release"
																	busyLabel="Releasing…"
																	confirmText={releaseConfirmationText(line)}
																	busy={busyReservationRef === line.reservation_ref}
																	onconfirm={() => handleRelease(line)}
																/>
															{:else}
																<span class="text-ink-soft">{line.status === 'released' ? 'Released' : 'Picked'}</span>
															{/if}
														</li>
													{/each}
												</ul>
											</td>
										</tr>
									{/if}
								</tbody>
							{/each}
						</table>
					</div>
				{/if}

				{#if ordersDone.length > 0}
					<div class="grid gap-3">
						<h3 class="text-base">Finished in the warehouse</h3>
						<div class="card overflow-x-auto">
							<table class="w-full min-w-2xl border-collapse text-sm">
								<caption class="sr-only">Orders sent to print or released, newest first</caption>
								<thead class="text-left">
									<tr class="border-b border-line-strong">
										<th scope="col" class="w-44 px-4 py-2 font-semibold">Order</th>
										<th scope="col" class="px-4 py-2 font-semibold">Items</th>
										<th scope="col" class="w-60 px-4 py-2 text-right font-semibold">Status</th>
									</tr>
								</thead>
								<tbody>
									{#each ordersDone as order (order.order_number)}
										<tr id="order-row-{order.order_number}" tabindex="-1" class="border-b border-line align-top last:border-b-0">
											<th scope="row" class="px-4 py-2.5 text-left font-medium whitespace-nowrap tabular-nums">{order.order_number}</th>
											<td class="px-4 py-2">{@render orderLines(order)}</td>
											<td class="px-4 py-2.5 text-right">{orderStatusLabel(order)}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>
				{/if}
			{/if}
		</section>
	{/if}

	{#if section === 'stock'}
		<!-- 1. Stock (US-WH-02, US-WH-03, US-WH-15) -->
		<section id="stock" aria-labelledby="stock-heading" class="grid gap-3">
			<div class="flex flex-wrap items-end justify-between gap-3">
				<h2 id="stock-heading">Stock</h2>
				<div class="flex flex-wrap items-center gap-x-6 gap-y-2">
					<input
						type="search"
						class="input w-64"
						placeholder="Search SKU or name"
						aria-label="Search stock by SKU or name"
						bind:value={stockSearch}
						onkeydown={(event) => event.key === 'Escape' && (stockSearch = '')}
					/>
					<label class="flex items-center gap-2 text-sm">
						<input type="checkbox" class="size-4 accent-accent" bind:checked={onlyBelowReorderPoint} />
						Only below reorder point
					</label>
				</div>
			</div>

			{#if isLoading}
				<div class="card overflow-hidden" aria-busy="true" aria-label="Loading stock">
					<div class="h-9 border-b border-line bg-surface"></div>
					{#each [1, 2, 3, 4] as row (row)}
						<div class="flex gap-4 border-b border-line px-4 py-3 last:border-b-0">
							<div class="h-3.5 w-20 rounded bg-line motion-safe:animate-pulse"></div>
							<div class="h-3.5 flex-1 rounded bg-line motion-safe:animate-pulse"></div>
							<div class="h-3.5 w-24 rounded bg-line motion-safe:animate-pulse"></div>
						</div>
					{/each}
					<p class="sr-only">Loading stock…</p>
				</div>
			{:else if errorMessage}
				<p class="notice-error" role="alert">
					Could not load the warehouse: {errorMessage}. Is the API gateway running on {GATEWAY_URL}?
				</p>
			{:else if stock.length === 0}
				<p class="notice-info">There are no products yet.</p>
			{:else}
				<div class="card max-h-[65vh] overflow-auto">
					<table class="w-full border-collapse text-sm">
						<caption class="sr-only">Stock per SKU and where it is</caption>
						<thead class="sticky top-0 z-10 bg-surface text-xs text-ink-soft">
							<tr class="border-b border-line">
								<th scope="col" class="px-2 py-2 text-left font-semibold">SKU</th>
								<th scope="col" class="px-2 py-2 text-left font-semibold">Name</th>
								<th scope="col" class="num px-2 py-2 font-semibold">Price</th>
								<th scope="col" class="num px-2 py-2 font-semibold">Hong Kong</th>
								<th scope="col" class="num px-2 py-2 font-semibold">In transit</th>
								<th scope="col" class="num px-2 py-2 font-semibold">Middelburg</th>
								<th scope="col" class="num px-2 py-2 font-semibold" title="Hong Kong + in transit + Middelburg">Total owned</th>
								<th scope="col" class="num px-2 py-2 font-semibold">Reserved</th>
								<th scope="col" class="num px-2 py-2 font-semibold" title="Middelburg − reserved; only this can be sold">Available</th>
								<th scope="col" class="num px-2 py-2 font-semibold">Reorder point</th>
								<th scope="col" class="px-2 py-2 text-left font-semibold">Status</th>
								<th scope="col" class="px-2 py-2"><span class="sr-only">Actions</span></th>
							</tr>
						</thead>
						<tbody>
							{#each shownStock as row (row.sku)}
								{@const isCorrectionOpen = correctionSku === row.sku}
								{@const isOrderOpen = orderSku === row.sku}
								{@const isOpen = isCorrectionOpen || isOrderOpen}
								<tr class="border-b border-line last:border-b-0 hover:bg-surface {isOpen ? 'border-b-0 bg-surface' : ''}">
									<th scope="row" class="px-2 py-2 text-left font-semibold whitespace-nowrap">{row.sku}</th>
									<td class="px-2 py-2 whitespace-nowrap">
										{row.name}
										<span class="hint ml-1">{[row.size, row.colour].filter(Boolean).join(' · ')}</span>
									</td>
									<td class="num px-2 py-2">{formatPrice(row.unit_price_cents)}</td>
									{#each [['quantity_hong_kong', row.quantity_hong_kong], ['quantity_in_transit', row.quantity_in_transit], ['quantity_on_hand', row.quantity_on_hand]] as [field, value] (field)}
										<td class="num px-2 py-2" class:flash={flashing[`${row.sku}:${field}`]}>{value}</td>
									{/each}
									<td class="num px-2 py-2 font-semibold" class:flash={flashing[`${row.sku}:quantity_owned`]}>
										{row.quantity_owned}
									</td>
									<td class="num px-2 py-2" class:flash={flashing[`${row.sku}:quantity_reserved`]}>{row.quantity_reserved}</td>
									<td class="num px-2 py-2 font-semibold" class:flash={flashing[`${row.sku}:available_quantity`]}>
										{row.available_quantity}
									</td>
									<td class="num px-2 py-2 text-ink-soft" class:flash={flashing[`${row.sku}:reorder_point`]}>
										{row.reorder_point}
									</td>
									<td class="px-2 py-2">
										{#if row.below_reorder_point}
											<span class="font-semibold whitespace-nowrap text-warning">{stockStatusLabel(row)}</span>
										{/if}
										{#if row.low_stock_alert_open}
											<span class="hint block">{lowStockAlertText(row)}</span>
										{/if}
										{#if !row.on_product_list}
											<span class="hint block">Not sold in the web shop</span>
										{/if}
									</td>
									<td class="px-2 py-2 text-right">
										{#if row.on_product_list}
											<div class="flex justify-end gap-2">
												<button
													type="button"
													id="order-{row.sku}"
													class="btn-quiet"
													aria-expanded={isOrderOpen}
													onclick={() => toggleOrderForm(row)}
													aria-label="{isOrderOpen ? 'Close the order of' : 'Order from Hong Kong:'} {row.sku}"
												>
													{isOrderOpen ? 'Close' : 'Order'}
												</button>
												<button
													type="button"
													id="correct-{row.sku}"
													class="btn-quiet"
													aria-expanded={isCorrectionOpen}
													onclick={() => toggleCorrection(row)}
													aria-label="{isCorrectionOpen ? 'Close' : 'Correct'} the stock of {row.sku}"
												>
													{isCorrectionOpen ? 'Close' : 'Correct'}
												</button>
											</div>
										{/if}
									</td>
								</tr>
								{#if isOrderOpen}
									<tr class="border-b border-line bg-surface last:border-b-0">
										<td colspan="12" class="px-3 pb-3">
											<form
												class="flex flex-wrap items-end gap-3 border-t border-line pt-3"
												onsubmit={handlePurchaseOrder}
												aria-label="Order {row.sku} from Hong Kong"
											>
												<label class="field">
													Quantity to order from Hong Kong
													<input
														class="input num w-40"
														type="number"
														min="1"
														step="1"
														bind:value={orderQuantity}
														bind:this={orderQuantityInput}
														onkeydown={(event) => event.key === 'Escape' && closeOrderForm()}
													/>
												</label>
												<button type="button" class="btn-secondary" onclick={closeOrderForm}>Cancel</button>
												<button type="submit" class="btn-primary" disabled={isOrdering}>
													{isOrdering ? 'Sending…' : 'Send to Hong Kong'}
												</button>
												<p class="hint basis-full">
													Filled in with the reorder quantity of {row.sku}. The purchase order then shows under Goods receipt.
												</p>
											</form>
										</td>
									</tr>
								{/if}
								{#if isCorrectionOpen}
									<tr class="border-b border-line bg-surface last:border-b-0">
										<td colspan="12" class="px-3 pb-3">
											<form
												class="flex flex-wrap items-end gap-3 border-t border-line pt-3"
												onsubmit={handleCorrection}
												aria-label="Correct the stock of {row.sku}"
											>
												<label class="field">
													Counted quantity in Middelburg
													<input
														class="input num w-40"
														type="number"
														min="0"
														step="1"
														bind:value={correctionQuantity}
														bind:this={correctionQuantityInput}
														onkeydown={(event) => event.key === 'Escape' && closeCorrection()}
														placeholder="e.g. 5"
													/>
												</label>
												<button type="button" class="btn-secondary" onclick={closeCorrection}>Cancel</button>
												<button type="submit" class="btn-primary" disabled={isCorrecting}>
													{isCorrecting ? 'Saving…' : 'Save correction'}
												</button>
												<p class="hint basis-full">
													Now <span class="tabular-nums">{row.quantity_on_hand}</span> in Middelburg,
													<span class="tabular-nums">{row.quantity_reserved}</span> reserved. The quantity cannot be lower than
													the reserved stock.
												</p>
											</form>
										</td>
									</tr>
								{/if}
							{:else}
								<tr>
									<td colspan="12" class="px-3 py-4 text-ink-soft">
										{stockSearch.trim()
											? `No product matches "${stockSearch.trim()}"${onlyBelowReorderPoint ? ' below its reorder point' : ''}.`
											: 'No SKU is below its reorder point.'}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>
	{/if}

	{#if section === 'goods-receipt'}
		<!-- 3. Goods receipt (US-WH-09) -->
		<section id="goods-receipt" aria-labelledby="receipt-heading" class="grid gap-3">
			<h2 id="receipt-heading">Goods receipt</h2>
			{#if !isLoading && !errorMessage}
				<form class="card grid gap-3 p-3" onsubmit={handleReceipt}>
					{#if purchaseOrders.length === 0}
						<p class="hint">There are no open purchase orders.</p>
					{:else}
						<label class="field max-w-xl">
							Purchase order from Hong Kong
							<select class="input" bind:value={receiptPoNumber} onchange={choosePurchaseOrder}>
								<option value="" disabled>Choose a purchase order</option>
								{#each purchaseOrders as order (order.po_number)}
									<option value={order.po_number}>{purchaseOrderLabel(order)}</option>
								{/each}
							</select>
						</label>
						{#if receiptLines.length > 0}
							<table class="w-full max-w-xl border-collapse text-sm">
								<caption class="sr-only">Ordered and received quantity per SKU</caption>
								<thead class="text-xs text-ink-soft">
									<tr class="border-b border-line">
										<th scope="col" class="py-1.5 pr-3 text-left font-semibold">Line</th>
										<th scope="col" class="py-1.5 pr-3 text-left font-semibold">SKU</th>
										<th scope="col" class="num py-1.5 pr-3 font-semibold">Ordered</th>
										<th scope="col" class="num py-1.5 font-semibold">Received</th>
									</tr>
								</thead>
								<tbody>
									{#each receiptLines as line (line.line_number)}
										<tr class="border-b border-line last:border-b-0">
											<td class="py-1.5 pr-3 tabular-nums">{line.line_number}</td>
											<td class="py-1.5 pr-3 font-semibold">{line.sku}</td>
											<td class="num py-1.5 pr-3">{line.requested_quantity}</td>
											<td class="num py-1.5">
												<input
													class="input num w-24"
													type="number"
													min="0"
													step="1"
													bind:value={line.quantity}
													aria-label="Received quantity of {line.sku}"
												/>
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
							<p class="hint">
								Change a quantity when more or less arrived than was ordered; the warehouse then saves a quantity mismatch
								alert.
							</p>
						{/if}
						<div>
							<button type="submit" class="btn-primary" disabled={isReceiving || receiptLines.length === 0}>
								{isReceiving ? 'Registering…' : 'Register receipt'}
							</button>
						</div>
					{/if}
				</form>
			{/if}
		</section>
	{/if}
</main>
