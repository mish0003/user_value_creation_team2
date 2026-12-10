<script lang="ts">
	import { onMount } from 'svelte';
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
		stockStatusLabel,
		lowStockAlertText,
		orderStatusLabel,
		formatPrice,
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

	let stock = $state<StockRow[]>([]);
	let orders = $state<OrderReservations[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

	// The warehouse has no login: the name is saved with the stock movement (operator_id)
	let operatorName = $state('');
	// The result of the last button click, shown above the tables
	let outcome = $state<SentToPrintOutcome | null>(null);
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

	async function refresh() {
		try {
			[stock, orders, purchaseOrders] = await Promise.all([loadStock(), loadOrders(), loadOpenPurchaseOrders()]);
			errorMessage = '';
		} catch (error) {
			// Show a clear message instead of an empty page when the API is not running
			errorMessage = error instanceof Error ? error.message : 'Could not load the warehouse';
		} finally {
			isLoading = false;
		}
	}

	// "Sent to print" (US-WH-10): asks to confirm the pick, then picks the blanks, books DHL to bring them to printing,
	// tells the control tower and reloads both tables, so the lower stock shows right away
	async function handleSendToPrint(order: OrderReservations) {
		if (!confirm(pickConfirmationText(order))) return;

		busyOrderNumber = order.order_number;
		outcome = await sendToPrint(order.order_number, operatorName);
		busyOrderNumber = null;
		await refresh();
	}

	// "Release" (US-WH-06): gives the stock of one reserved line back, then reloads both tables,
	// so the higher available stock shows right away. Asks first, because it cannot be undone.
	async function handleRelease(line: Reservation) {
		const confirmed = confirm(
			`Release ${line.reservation_ref} (${line.quantity} × ${line.sku} for ${line.order_number})? The stock becomes available for other orders again.`
		);
		if (!confirmed) return;

		busyReservationRef = line.reservation_ref;
		outcome = await releaseReservation(line);
		busyReservationRef = null;
		await refresh();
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
			stock = replaceStockRow(stock, result.row);
			correctionQuantity = null;
		}
		await refresh();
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
		refresh();
		const timer = setInterval(refresh, 5000);
		return () => clearInterval(timer);
	});
</script>

<svelte:head>
	<title>Warehouse – stock and reservations</title>
</svelte:head>

<main>
	<h1>Warehouse (Middelburg)</h1>
	<p>Stock per SKU and where it is, and the orders that have stock reserved.</p>

	{#if outcome}
		<p class="outcome {outcome.kind}">{outcome.message}</p>
	{/if}

	{#if isLoading}
		<p>Loading stock…</p>
	{:else if errorMessage}
		<p class="error">Could not load the warehouse: {errorMessage}. Is the API gateway running on {GATEWAY_URL}?</p>
	{:else}
		<label class="operator">
			Your name (saved with the stock movement)
			<input bind:value={operatorName} maxlength="100" placeholder="e.g. Jan de Vries" />
		</label>

		<h2>Stock</h2>
		<form class="correction" onsubmit={handleCorrection}>
			<h3>Stock correction</h3>
			<label>
				SKU
				<select bind:value={correctionSku}>
					<option value="" disabled>Choose a SKU</option>
					{#each correctableStock as row (row.sku)}
						<option value={row.sku}>{row.sku} – {row.name}</option>
					{/each}
				</select>
			</label>
			<label>
				Corrected quantity in Middelburg
				<input type="number" min="0" step="1" bind:value={correctionQuantity} placeholder="e.g. 5" />
			</label>
			<button type="submit" disabled={isCorrecting}>Save correction</button>
			{#if correctionRow}
				<p class="hint">
					Now {correctionRow.quantity_on_hand} in Middelburg, {correctionRow.quantity_reserved} reserved, re-order point
					{correctionRow.reorder_point}. The quantity cannot be lower than the reserved stock.
				</p>
			{/if}
		</form>

		<form class="receipt" onsubmit={handleReceipt}>
			<h3>Goods receipt from Hong Kong</h3>
			{#if purchaseOrders.length === 0}
				<p class="hint">There are no open purchase orders.</p>
			{:else}
				<label>
					Purchase order
					<select bind:value={receiptPoNumber} onchange={choosePurchaseOrder}>
						<option value="" disabled>Choose a purchase order</option>
						{#each purchaseOrders as order (order.po_number)}
							<option value={order.po_number}>{purchaseOrderLabel(order)}</option>
						{/each}
					</select>
				</label>
				{#if receiptLines.length > 0}
					<table class="receipt-lines">
						<thead>
							<tr>
								<th>Line</th>
								<th>SKU</th>
								<th class="number">Ordered</th>
								<th class="number">Received</th>
							</tr>
						</thead>
						<tbody>
							{#each receiptLines as line (line.line_number)}
								<tr>
									<td>{line.line_number}</td>
									<td>{line.sku}</td>
									<td class="number">{line.requested_quantity}</td>
									<td class="number">
										<input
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
				<button type="submit" disabled={isReceiving || receiptLines.length === 0}>Register receipt</button>
			{/if}
		</form>

		{#if stock.length === 0}
			<p>There are no products yet.</p>
		{:else}
			<table>
				<thead>
					<tr>
						<th rowspan="2">SKU</th>
						<th rowspan="2">Product</th>
						<th rowspan="2">Size</th>
						<th rowspan="2">Colour</th>
						<th rowspan="2">Price</th>
						<th colspan="4" class="group">Where the stock is (US-WH-03)</th>
						<th colspan="2" class="group">Available to sell</th>
						<th rowspan="2" class="number">Re-order point</th>
						<th rowspan="2">Status</th>
						<th rowspan="2">On product list</th>
					</tr>
					<tr>
						<th class="number">Middelburg</th>
						<th class="number">In transit</th>
						<th class="number">Hong Kong</th>
						<th class="number">Total owned</th>
						<th class="number">Reserved</th>
						<th class="number">Available</th>
					</tr>
				</thead>
				<tbody>
					{#each stock as row (row.sku)}
						<tr class:low={row.below_reorder_point}>
							<td>{row.sku}</td>
							<td>{row.name}</td>
							<td>{row.size ?? '-'}</td>
							<td>{row.colour ?? '-'}</td>
							<td>{formatPrice(row.unit_price_cents)}</td>
							<td class="number">{row.quantity_on_hand}</td>
							<td class="number">{row.quantity_in_transit}</td>
							<td class="number">{row.quantity_hong_kong}</td>
							<td class="number"><strong>{row.quantity_owned}</strong></td>
							<td class="number">{row.quantity_reserved}</td>
							<td class="number"><strong>{row.available_quantity}</strong></td>
							<td class="number">{row.reorder_point}</td>
							<td>
								{#if row.below_reorder_point}
									<span class="label-low">{stockStatusLabel(row)}</span>
								{/if}
								{#if row.low_stock_alert_open}
									<span class="label-alerted">{lowStockAlertText(row)}</span>
								{/if}
							</td>
							<td>{row.on_product_list ? 'Yes' : 'No – not sold in the web shop'}</td>
						</tr>
					{/each}
				</tbody>
			</table>
			<p class="hint">
				Total owned = Middelburg + in transit + Hong Kong. Available = Middelburg − reserved; stock in transit or in Hong
				Kong cannot be sold yet. SKUs whose available stock is below the re-order point are marked 'Below reorder point'.
			</p>
		{/if}

		<h2>Orders with reserved stock</h2>
		<p class="hint">Orders still to pick are at the top, oldest first.</p>

		{#if orders.length === 0}
			<p>There are no reservations yet.</p>
		{:else}
			<table>
				<thead>
					<tr>
						<th>Order number</th>
						<th>Lines</th>
						<th>Status</th>
						<th></th>
					</tr>
				</thead>
				<tbody>
					{#each orders as order (order.order_number)}
						<tr>
							<td>{order.order_number}</td>
							<td>
								{#each order.lines as line (line.reservation_ref)}
									<div class="line">
										{line.line_number}. {line.sku} × {line.quantity} <small>({line.reservation_ref}, {line.status})</small>
										{#if canRelease(line)}
											<button
												class="release"
												onclick={() => handleRelease(line)}
												disabled={busyReservationRef === line.reservation_ref}
											>
												Release
											</button>
										{/if}
									</div>
								{/each}
							</td>
							<td><span class:to-pick={canSendToPrint(order)}>{orderStatusLabel(order)}</span></td>
							<td>
								{#if canSendToPrint(order)}
									<button
										onclick={() => handleSendToPrint(order)}
										disabled={busyOrderNumber === order.order_number}
									>
										Sent to print
									</button>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}

		<h2>Returns</h2>
		<form class="returns" onsubmit={handleFindReturnOrder}>
			<label>
				Order number of the returned products
				<input bind:value={returnOrderNumber} placeholder="e.g. ORD-2026-000102" autocomplete="off" />
			</label>
			<button type="submit">Show lines</button>
		</form>
		{#if returnOrderShown && returnLines.length > 0}
			<table class="return-lines">
				<thead>
					<tr>
						<th>Line</th>
						<th>SKU</th>
						<th class="number">Shipped</th>
						<th class="number">Already returned</th>
						<th class="number">Returned now</th>
						<th>Condition</th>
					</tr>
				</thead>
				<tbody>
					{#each returnLines as line (line.line_number)}
						<tr>
							<td>{line.line_number}</td>
							<td>{line.sku}</td>
							<td class="number">{line.quantity_shipped}</td>
							<td class="number">{line.quantity_returned}</td>
							{#if notReturnableReason(line)}
								<td colspan="2" class="hint">{notReturnableReason(line)}</td>
							{:else}
								<td class="number">
									<input
										type="number"
										min="0"
										max={line.returnable_quantity}
										step="1"
										bind:value={line.quantity}
										aria-label="Returned quantity of {line.sku}, line {line.line_number}"
									/>
								</td>
								<td>
									<select bind:value={line.condition} aria-label="Condition of {line.sku}, line {line.line_number}">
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
			<button onclick={handleRegisterReturn} disabled={isReturning}>Register return</button>
		{/if}
	{/if}
</main>

<style>
	main {
		font-family: system-ui, sans-serif;
		max-width: 1100px;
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
		vertical-align: top;
	}

	.number {
		text-align: right;
	}

	th.group {
		text-align: center;
		border-bottom: 1px solid #999;
	}

	.line {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin-bottom: 0.25rem;
	}

	button.release {
		font-size: 0.8rem;
		padding: 0.1rem 0.5rem;
	}

	.low {
		color: #b00020;
		font-weight: 600;
	}

	.to-pick {
		font-weight: 600;
		color: #8a5300;
	}

	.label-alerted {
		display: inline-block;
		margin-left: 0.25rem;
		color: #555;
		font-size: 0.85rem;
		white-space: nowrap;
	}

	.label-low {
		background: #fdecea;
		color: #b00020;
		border-radius: 4px;
		padding: 0.1rem 0.4rem;
		white-space: nowrap;
	}

	.hint {
		color: #555;
		font-size: 0.9rem;
	}

	.operator {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		max-width: 20rem;
		margin-bottom: 1rem;
	}

	input,
	select {
		padding: 0.4rem;
		font: inherit;
	}

	.returns {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.75rem;
		margin-bottom: 1rem;
	}

	.returns label {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.return-lines {
		max-width: 48rem;
		margin-bottom: 0.5rem;
	}

	.return-lines input {
		width: 5rem;
		text-align: right;
	}

	.receipt {
		padding: 0.75rem 1rem;
		margin-bottom: 1rem;
		border: 1px solid #ddd;
		border-radius: 4px;
	}

	.receipt h3 {
		margin: 0 0 0.5rem;
		font-size: 1rem;
	}

	.receipt label {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		max-width: 32rem;
		margin-bottom: 0.5rem;
	}

	.receipt-lines {
		max-width: 32rem;
		margin-bottom: 0.5rem;
	}

	.receipt-lines input {
		width: 6rem;
		text-align: right;
	}

	.correction {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.75rem;
		padding: 0.75rem 1rem;
		margin-bottom: 1rem;
		border: 1px solid #ddd;
		border-radius: 4px;
	}

	.correction h3 {
		width: 100%;
		margin: 0;
		font-size: 1rem;
	}

	.correction label {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.correction .hint {
		width: 100%;
		margin: 0;
	}

	.outcome {
		padding: 0.75rem 1rem;
		border-radius: 4px;
	}

	.success {
		background: #e6f4ea;
		color: #1e6b34;
	}

	.warning {
		background: #fff4e5;
		color: #8a5300;
	}

	.error {
		color: #b00020;
	}

	.outcome.error {
		background: #fdecea;
	}
</style>
