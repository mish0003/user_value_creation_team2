<script lang="ts">
	// #280: an A6 job ticket that goes with the product to the packing table.
	// Scanning its QR code types the print number into the search box of the queue.
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { loadPrintJob, NO_TEXT_MESSAGE, type PrintJobDetail } from '#lib/printing/printJobDetail.js';
	import { ticketQrText, makeQrCode } from '#lib/printing/ticket.js';
	import { reprintBadge } from '#lib/printing/statusBadge.js';

	const printJobId = Number(page.params.id);

	let printJob = $state<PrintJobDetail | null>(null);
	let qrCode = $state('');
	let errorMessage = $state('');

	onMount(async () => {
		try {
			printJob = await loadPrintJob(printJobId);
			qrCode = await makeQrCode(ticketQrText(printJob));
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not load the print job';
		}
	});
</script>

<svelte:head>
	<title>Ticket {printJob?.print_number ?? ''}</title>
</svelte:head>

<!-- Only on the screen: the printer gets the ticket alone -->
<div class="screen-only">
	<a href="/print-jobs/{printJobId}">← Back to the print job</a>
	<button class="primary" onclick={() => window.print()} disabled={!printJob}>Print ticket</button>
</div>

{#if errorMessage}
	<p role="alert">Could not load the print job: {errorMessage}</p>
{:else if !printJob}
	<p>Loading…</p>
{:else}
	<article class="ticket">
		<header>
			<span class="brand">PRINT<span>Z</span></span>
			<span>Job ticket</span>
		</header>

		<p class="print-number">{printJob.print_number}</p>
		{#if printJob.is_reprint}
			<p class="reprint">{reprintBadge(printJob.reprint_number).label} – replaces a returned product</p>
		{/if}

		<div class="middle">
			{#if qrCode}
				<img class="qr" src={qrCode} alt="QR code with {ticketQrText(printJob)}" />
			{/if}
			<dl>
				<dt>Order</dt>
				<dd>{printJob.order_number}</dd>
				<dt>Line</dt>
				<dd>{printJob.line_number}</dd>
				<dt>Product</dt>
				<dd>{printJob.product_type}</dd>
				<dt>SKU</dt>
				<dd>{printJob.sku}</dd>
				<dt>Size</dt>
				<dd>{printJob.size ?? 'one size'}</dd>
				<dt>Quantity</dt>
				<dd>{printJob.quantity}</dd>
			</dl>
		</div>

		<p class="label">Text</p>
		<!-- pre-wrap: the packer compares the print with the text exactly as the customer typed it -->
		<p class="text">{printJob.text ?? NO_TEXT_MESSAGE}</p>
	</article>
{/if}

<style>
	.screen-only {
		display: flex;
		justify-content: space-between;
		align-items: center;
		max-width: 105mm;
		margin: 24px auto 12px;
	}

	/* A6 = 105 × 148 mm, the size of a postcard */
	.ticket {
		box-sizing: border-box;
		width: 105mm;
		height: 148mm;
		margin: 0 auto 32px;
		padding: 8mm;
		background: #ffffff;
		color: #000000;
		border: 1px solid var(--border);
		font-family: var(--font);
		overflow: hidden;
	}

	.ticket header {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		padding-bottom: 3mm;
		border-bottom: 2px solid #000000;
		font-size: 11pt;
	}

	.brand {
		font-weight: 800;
		letter-spacing: 0.12em;
	}

	.print-number {
		margin: 4mm 0 1mm;
		font-family: var(--mono);
		font-size: 26pt;
		font-weight: 800;
	}

	.reprint {
		margin: 0;
		font-weight: 700;
	}

	.middle {
		display: flex;
		gap: 5mm;
		align-items: center;
		margin: 4mm 0;
	}

	.qr {
		width: 34mm;
		height: 34mm;
		/* keeps the QR squares sharp instead of blurry */
		image-rendering: pixelated;
	}

	dl {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 1mm 3mm;
		margin: 0;
		font-size: 10pt;
	}

	dt {
		color: #444444;
	}

	dd {
		margin: 0;
		font-family: var(--mono);
	}

	.label {
		margin: 0 0 1mm;
		font-size: 9pt;
		color: #444444;
	}

	.text {
		margin: 0;
		padding: 2mm 3mm;
		border: 1px solid #000000;
		white-space: pre-wrap;
		font-size: 13pt;
	}

	/* On paper: one A6 page with only the ticket, no top bar and no buttons */
	@media print {
		@page {
			size: A6;
			margin: 0;
		}

		:global(body) {
			background: #ffffff;
		}

		.screen-only {
			display: none;
		}

		.ticket {
			margin: 0;
			border: 0;
		}
	}
</style>
