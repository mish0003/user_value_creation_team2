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
		orderStatus,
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
		receiveGoods,
		type PurchaseOrder,
		type ReceiptLine
	} from '#lib/warehouse/goodsReceipt.js';
	import {
		loadReturnLines,
		notReturnableReason,
		registerReturns,
		returnFormLines,
		returnLinesError,
		RETURN_CONDITION_LABELS,
		type ReturnFormLine
	} from '#lib/warehouse/returns.js';
	import { changedStockCells, loadOperatorName, saveOperatorName } from '#lib/warehouse/ui.js';
	import Toast from '#lib/warehouse/Toast.svelte';
	import ConfirmAction from '#lib/warehouse/ConfirmAction.svelte';

	let stock = $state<StockRow[]>([]);
	let orders = $state<OrderReservations[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

	// The warehouse has no login: the name is saved with the stock movement (operator_id)
	let operatorName = $state('');
	// The result of the last button click, shown as a toast at the top right until it is closed
	let outcome = $state<SentToPrintOutcome | null>(null);

	// Stock table: only the SKUs below their reorder point, when the toggle is on
	let onlyBelowReorderPoint = $state(false);
	let shownStock = $derived(onlyBelowReorderPoint ? stock.filter((row) => row.below_reorder_point) : stock);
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
	let correctableStock = $derived(stock.filter((row) => row.on_product_list));
	let correctionRow = $derived(stock.find((row) => row.sku === correctionSku));

	// Goods receipt form (US-WH-09): the open purchase orders to Hong Kong and the quantities that arrived
	let purchaseOrders = $state<PurchaseOrder[]>([]);
	let receiptPoNumber = $state('');
	let receiptLines = $state<ReceiptLine[]>([]);
	let isReceiving = $state(false);

	// Returns form (US-WH-11): the order the products came back from and its lines
	let returnOrderNumber = $state('');
	let returnOrderShown = $state(''); // the order whose lines are shown below the field
	let returnLines = $state<ReturnFormLine[]>([]);
	let isReturning = $state(false);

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
		busyOrderNumber = order.order_number;
		await focusOrder(order.order_number);
		outcome = await sendToPrint(order.order_number, operatorName);
		busyOrderNumber = null;
		await refresh();
		// The picked order moves down the list, so the focus goes to the next order to pick instead of following it
		await focusOrder(orders.find(canSendToPrint)?.order_number);
	}

	// After Sent to print or Release the button is busy and then disappears, so the keyboard focus goes to an
	// order card instead, or to the Orders heading when there is no such order
	async function focusOrder(orderNumber: string | undefined) {
		await tick();
		const card = orderNumber ? document.getElementById(`order-card-${orderNumber}`) : null;
		(card ?? document.getElementById('orders-heading'))?.focus();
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
			correctionQuantity = null;
		}
		await refresh();
	}

	// "Correct" on a stock row: fills in the correction form's SKU and puts the cursor in the quantity field
	async function startCorrection(row: StockRow) {
		correctionSku = row.sku;
		correctionQuantity = null;
		await tick();
		correctionQuantityInput?.focus();
		correctionQuantityInput?.scrollIntoView({ block: 'center' });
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

	// "Show lines": loads the lines of the order the products came back from
	async function handleFindReturnOrder(event: SubmitEvent) {
		event.preventDefault();
		const orderNumber = returnOrderNumber.trim().toUpperCase();
		if (!orderNumber) {
			outcome = { kind: 'error', message: 'Enter the order number of the returned products.' };
			return;
		}
		const result = await loadReturnLines(orderNumber);
		if ('error' in result) {
			outcome = { kind: 'error', message: result.error };
			returnLines = [];
			returnOrderShown = '';
			return;
		}
		returnOrderShown = orderNumber;
		returnLines = returnFormLines(result.lines);
		outcome = null;
	}

	// "Register return" (US-WH-11): sellable products go back into the available stock, written-off ones are recorded
	async function handleRegisterReturn() {
		const error = returnLinesError(returnLines);
		if (error) {
			outcome = { kind: 'error', message: error };
			return;
		}

		isReturning = true;
		outcome = await registerReturns(returnOrderShown, returnLines, operatorName);
		isReturning = false;
		if (outcome.kind !== 'error') {
			// Show what can still come back now, and the higher stock in the tables
			const result = await loadReturnLines(returnOrderShown);
			returnLines = 'error' in result ? [] : returnFormLines(result.lines);
		}
		await refresh();
	}

	// Load when the page opens, and every 5 seconds, so new web shop orders appear by themselves
	onMount(() => {
		operatorName = loadOperatorName();
		refresh();
		const timer = setInterval(refresh, 5000);
		return () => clearInterval(timer);
	});
</script>
<svelte:head>
	<title>Warehouse · Middelburg</title>
</svelte:head>

<a href="#stock" class="btn-primary sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50">Skip to stock</a>

<Toast {outcome} onclose={() => (outcome = null)} />

<header class="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur">
	<div class="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-2.5">
		<h1>Warehouse <span class="text-ink-soft">·</span> Middelburg</h1>
		<label class="flex items-center gap-2 text-xs font-semibold text-ink-soft">
			Operator
			<input
				class="input w-48"
				bind:value={operatorName}
				onchange={rememberOperator}
				maxlength="100"
				placeholder="e.g. Jan de Vries"
				aria-describedby="operator-hint"
			/>
			<span id="operator-hint" class="sr-only">Saved with every stock change you make</span>
		</label>
	</div>
	<nav aria-label="Sections" class="border-t border-line">
		<ul class="mx-auto flex max-w-7xl gap-1 px-4 py-1 text-sm">
			<li><a class="inline-block rounded px-2 py-1" href="#stock">Stock</a></li>
			<li aria-hidden="true" class="py-1 text-ink-soft">·</li>
			<li><a class="inline-block rounded px-2 py-1" href="#orders">Orders to pick</a></li>
			<li aria-hidden="true" class="py-1 text-ink-soft">·</li>
			<li><a class="inline-block rounded px-2 py-1" href="#goods-receipt">Goods receipt</a></li>
		</ul>
	</nav>
</header>

<main class="mx-auto grid max-w-7xl gap-8 px-5 py-6">
	<!-- 1. Stock (US-WH-02, US-WH-03, US-WH-15) -->
	<section id="stock" aria-labelledby="stock-heading" class="grid gap-3">
		<div class="flex flex-wrap items-end justify-between gap-3">
			<div>
				<h2 id="stock-heading">Stock</h2>
				<p class="hint">
					Total owned = Hong Kong + in transit + Middelburg. Available = Middelburg − reserved; only that can be sold.
				</p>
			</div>
			<label class="flex items-center gap-2 text-sm">
				<input type="checkbox" class="size-4 accent-accent" bind:checked={onlyBelowReorderPoint} />
				Only below reorder point
			</label>
		</div>

		{#if !isLoading && !errorMessage}
			<form class="card flex flex-wrap items-end gap-3 p-3" onsubmit={handleCorrection} aria-labelledby="correction-heading">
				<h3 id="correction-heading" class="w-full">Stock correction</h3>
				<label class="field">
					SKU
					<select class="input min-w-56" bind:value={correctionSku}>
						<option value="" disabled>Choose a SKU</option>
						{#each correctableStock as row (row.sku)}
							<option value={row.sku}>{row.sku} – {row.name}</option>
						{/each}
					</select>
				</label>
				<label class="field">
					Corrected quantity in Middelburg
					<input
						class="input num w-40"
						type="number"
						min="0"
						step="1"
						bind:value={correctionQuantity}
						bind:this={correctionQuantityInput}
						placeholder="e.g. 5"
					/>
				</label>
				<button type="submit" class="btn-primary" disabled={isCorrecting}>{isCorrecting ? 'Saving…' : 'Save correction'}</button>
				{#if correctionRow}
					<p class="hint w-full">
						Now <span class="tabular-nums">{correctionRow.quantity_on_hand}</span> in Middelburg,
						<span class="tabular-nums">{correctionRow.quantity_reserved}</span> reserved, re-order point
						<span class="tabular-nums">{correctionRow.reorder_point}</span>. The quantity cannot be lower than the reserved
						stock.
					</p>
				{/if}
			</form>
		{/if}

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
							<th scope="col" class="px-3 py-2 text-left font-semibold">SKU</th>
							<th scope="col" class="px-3 py-2 text-left font-semibold">Name</th>
							<th scope="col" class="num px-3 py-2 font-semibold">Price</th>
							<th scope="col" class="num px-3 py-2 font-semibold">Hong Kong</th>
							<th scope="col" class="num px-3 py-2 font-semibold">In transit</th>
							<th scope="col" class="num px-3 py-2 font-semibold">Middelburg</th>
							<th scope="col" class="num px-3 py-2 font-semibold">Total owned</th>
							<th scope="col" class="num px-3 py-2 font-semibold">Reserved</th>
							<th scope="col" class="num px-3 py-2 font-semibold">Available</th>
							<th scope="col" class="num px-3 py-2 font-semibold">Reorder point</th>
							<th scope="col" class="px-3 py-2 text-left font-semibold">Status</th>
							<th scope="col" class="px-3 py-2 text-left font-semibold">On product list</th>
							<th scope="col" class="px-3 py-2"><span class="sr-only">Correct</span></th>
						</tr>
					</thead>
					<tbody>
						{#each shownStock as row (row.sku)}
							<tr class="border-b border-line last:border-b-0 hover:bg-surface">
								<th
									scope="row"
									class="border-l-4 px-3 py-2 text-left font-mono text-xs font-semibold {row.below_reorder_point
										? 'border-l-warning-edge'
										: 'border-l-transparent'}"
								>
									{row.sku}
								</th>
								<td class="px-3 py-2 whitespace-nowrap">
									{row.name}
									<span class="hint ml-1">{[row.size, row.colour].filter(Boolean).join(' · ')}</span>
								</td>
								<td class="num px-3 py-2">{formatPrice(row.unit_price_cents)}</td>
								{#each [['quantity_hong_kong', row.quantity_hong_kong], ['quantity_in_transit', row.quantity_in_transit], ['quantity_on_hand', row.quantity_on_hand]] as [field, value] (field)}
									<td class="num px-3 py-2" class:flash={flashing[`${row.sku}:${field}`]}>{value}</td>
								{/each}
								<td class="num px-3 py-2 font-semibold" class:flash={flashing[`${row.sku}:quantity_owned`]}>
									{row.quantity_owned}
								</td>
								<td class="num px-3 py-2" class:flash={flashing[`${row.sku}:quantity_reserved`]}>{row.quantity_reserved}</td>
								<td class="num px-3 py-2 font-semibold" class:flash={flashing[`${row.sku}:available_quantity`]}>
									{row.available_quantity}
								</td>
								<td class="num px-3 py-2 text-ink-soft" class:flash={flashing[`${row.sku}:reorder_point`]}>
									{row.reorder_point}
								</td>
								<td class="px-3 py-2">
									<div class="flex flex-wrap items-center gap-1.5">
										{#if row.below_reorder_point}
											<span class="badge-warning">{stockStatusLabel(row)}</span>
										{:else}
											<span class="badge-neutral">OK</span>
										{/if}
										{#if row.low_stock_alert_open}
											<span class="hint">{lowStockAlertText(row)}</span>
										{/if}
									</div>
								</td>
								<td class="px-3 py-2">{row.on_product_list ? 'Yes' : 'No – not sold in the web shop'}</td>
								<td class="px-3 py-2 text-right">
									{#if row.on_product_list}
										<button
											type="button"
											class="btn-quiet"
											onclick={() => startCorrection(row)}
											aria-label="Correct the stock of {row.sku}"
										>
											Correct
										</button>
									{/if}
								</td>
							</tr>
						{:else}
							<tr>
								<td colspan="13" class="px-3 py-4 text-ink-soft">No SKU is below its reorder point.</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	<!-- 2. Orders to pick (US-WH-13, US-WH-10, US-WH-06) -->
	<section id="orders" aria-labelledby="orders-heading" class="grid gap-3">
		<div>
			<h2 id="orders-heading" tabindex="-1">Orders to pick</h2>
			<p class="hint">Orders still to pick come first, oldest first; orders already sent to print are below them.</p>
		</div>

		{#if !isLoading && !errorMessage}
			{#if orders.length === 0}
				<p class="notice-info">There are no reservations yet.</p>
			{:else}
				<ul class="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
					{#each orders as order (order.order_number)}
						<li
							id="order-card-{order.order_number}"
							class="card grid content-start gap-3 p-3"
							aria-labelledby="order-{order.order_number}"
							tabindex="-1"
						>
							<div class="flex items-center justify-between gap-2">
								<h3 id="order-{order.order_number}" class="font-mono text-sm tabular-nums">{order.order_number}</h3>
								{#if orderStatus(order) === 'picked'}
									<span class="badge-success">{orderStatusLabel(order)}</span>
								{:else}
									<span class="badge-neutral {orderStatus(order) === 'reserved' ? 'text-ink' : ''}">{orderStatusLabel(order)}</span>
								{/if}
							</div>
							<ul class="grid gap-1.5">
								{#each order.lines as line (line.reservation_ref)}
									<li class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 rounded-md bg-surface px-2.5 py-1.5">
										<span>
											<span class="text-xs text-ink-soft tabular-nums">{line.line_number}.</span>
											<span class="font-mono text-xs font-semibold">{line.sku}</span>
											<span class="tabular-nums">× {line.quantity}</span>
											<span class="hint">{line.reservation_ref} · {line.status}</span>
										</span>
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
										{/if}
									</li>
								{/each}
							</ul>
							{#if canSendToPrint(order)}
								<ConfirmAction
									label="Sent to print"
									confirmLabel="Confirm pick"
									busyLabel="Sending…"
									confirmText={pickConfirmationText(order)}
									busy={busyOrderNumber === order.order_number}
									onconfirm={() => handleSendToPrint(order)}
								/>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
	</section>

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
										<td class="py-1.5 pr-3 font-mono text-xs font-semibold">{line.sku}</td>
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

	<!-- Returns (US-WH-11) -->
	{#if !isLoading && !errorMessage}
		<details class="card group p-3">
			<summary class="cursor-pointer text-sm font-semibold text-ink-soft">Returns</summary>
			<div class="mt-3 grid gap-3">
				<form class="flex flex-wrap items-end gap-3" onsubmit={handleFindReturnOrder}>
					<label class="field">
						Order number of the returned products
						<input class="input w-56" bind:value={returnOrderNumber} placeholder="e.g. ORD-2026-000102" autocomplete="off" />
					</label>
					<button type="submit" class="btn-secondary">Show lines</button>
				</form>
				{#if returnOrderShown && returnLines.length > 0}
					<table class="w-full max-w-3xl border-collapse text-sm">
						<caption class="sr-only">Returned products of {returnOrderShown}</caption>
						<thead class="text-xs text-ink-soft">
							<tr class="border-b border-line">
								<th scope="col" class="py-1.5 pr-3 text-left font-semibold">Line</th>
								<th scope="col" class="py-1.5 pr-3 text-left font-semibold">SKU</th>
								<th scope="col" class="num py-1.5 pr-3 font-semibold">Shipped</th>
								<th scope="col" class="num py-1.5 pr-3 font-semibold">Already returned</th>
								<th scope="col" class="num py-1.5 pr-3 font-semibold">Returned now</th>
								<th scope="col" class="py-1.5 text-left font-semibold">Condition</th>
							</tr>
						</thead>
						<tbody>
							{#each returnLines as line (line.line_number)}
								<tr class="border-b border-line last:border-b-0">
									<td class="py-1.5 pr-3 tabular-nums">{line.line_number}</td>
									<td class="py-1.5 pr-3 font-mono text-xs font-semibold">{line.sku}</td>
									<td class="num py-1.5 pr-3">{line.quantity_shipped}</td>
									<td class="num py-1.5 pr-3">{line.quantity_returned}</td>
									{#if notReturnableReason(line)}
										<td colspan="2" class="hint py-1.5">{notReturnableReason(line)}</td>
									{:else}
										<td class="num py-1.5 pr-3">
											<input
												class="input num w-20"
												type="number"
												min="0"
												max={line.returnable_quantity}
												step="1"
												bind:value={line.quantity}
												aria-label="Returned quantity of {line.sku}, line {line.line_number}"
											/>
										</td>
										<td class="py-1.5">
											<select class="input" bind:value={line.condition} aria-label="Condition of {line.sku}, line {line.line_number}">
												{#each Object.entries(RETURN_CONDITION_LABELS) as [value, label] (value)}
													<option {value}>{label}</option>
												{/each}
											</select>
										</td>
									{/if}
								</tr>
							{/each}
						</tbody>
					</table>
					<p class="hint">
						Sellable products go back on the shelf and into the available stock. Written-off products are only recorded. To
						return some of a line as sellable and some as written off, register them one after the other.
					</p>
					<div>
						<button type="button" class="btn-primary" onclick={handleRegisterReturn} disabled={isReturning}>
							{isReturning ? 'Registering…' : 'Register return'}
						</button>
					</div>
				{/if}
			</div>
		</details>
	{/if}
</main>
