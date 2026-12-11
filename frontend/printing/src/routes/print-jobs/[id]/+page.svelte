<script lang="ts">
	// US-PR-04: open a print job and view the photo and text, so the operator prints exactly what was ordered
	import { onDestroy, onMount } from 'svelte';
	import { page } from '$app/state';
	import {
		loadPrintJob,
		loadPhoto,
		releasePhoto,
		photoFileName,
		NO_PHOTO_MESSAGE,
		NO_TEXT_MESSAGE,
		type PrintJobDetail,
		type PhotoResult
	} from '#lib/printing/printJobDetail.js';
	import TopBar from '#lib/printing/TopBar.svelte';
	import StatusBadge from '#lib/printing/StatusBadge.svelte';
	import { statusBadge, reprintBadge } from '#lib/printing/statusBadge.js';

	let printJob = $state<PrintJobDetail | null>(null);
	let photo = $state<PhotoResult | null>(null);
	let errorMessage = $state('');
	// True after the operator left the page
	let pageClosed = false;

	// Review of #236 (Mikolay): free the photo memory when the operator leaves the page
	onDestroy(() => {
		pageClosed = true;
		releasePhoto(photo);
	});

	onMount(async () => {
		const printJobId = Number(page.params.id);
		try {
			printJob = await loadPrintJob(printJobId);
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not load the print job';
			return;
		}
		// Only ask for the photo when the customer added one
		if (printJob.has_photo) {
			const loadedPhoto = await loadPhoto(printJobId);
			// The operator may have left while the photo was loading: then free it right away
			if (pageClosed) {
				releasePhoto(loadedPhoto);
				return;
			}
			photo = loadedPhoto;
		}
	});
</script>

<TopBar subtitle="Print job" />

<div class="page">
<p><a href="/">← Back to the print queue</a></p>

{#if errorMessage}
	<p role="alert">Could not load the print job: {errorMessage}</p>
{:else if !printJob}
	<p>Loading…</p>
{:else}
	<h1>Print job {printJob.print_number}</h1>

	<dl>
		<dt>Order</dt><dd>{printJob.order_number}, line {printJob.line_number}</dd>
		<dt>Product</dt><dd>{printJob.product_type} ({printJob.sku}), size {printJob.size ?? 'one size'}</dd>
		<dt>Quantity</dt><dd>{printJob.quantity}</dd>
		<dt>Status</dt>
		<dd>
			<StatusBadge badge={statusBadge(printJob.status, printJob.status_label)} />
			{#if printJob.is_reprint}<StatusBadge badge={reprintBadge(printJob.reprint_number)} />{/if}
		</dd>
	</dl>

	<h2>Text</h2>
	{#if printJob.text === null}
		<p>{NO_TEXT_MESSAGE}</p>
	{:else}
		<!-- pre-wrap keeps the spaces and line breaks exactly as the customer typed them -->
		<p class="customer-text">{printJob.text}</p>
	{/if}

	<h2>Photo</h2>
	{#if !printJob.has_photo}
		<p>{NO_PHOTO_MESSAGE}</p>
	{:else if !photo}
		<p>Loading the photo…</p>
	{:else if !photo.ok}
		<p role="alert">Photo not available yet. {photo.message}</p>
	{:else}
		<p><a href={photo.url} download={photoFileName(printJob, photo.contentType)}>Download photo</a></p>
		<!-- Full size: the photo is not made smaller; scroll when it is bigger than the screen -->
		<div class="photo-box">
			<img src={photo.url} alt="Customer photo for {printJob.print_number}" />
		</div>
	{/if}
{/if}
</div>

<style>
	dl { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 1rem; }
	dt { font-weight: bold; }
	dd { margin: 0; }
	.customer-text { white-space: pre-wrap; border: 1px solid #ccc; padding: 0.5rem; font-size: 1.1rem; }
	.photo-box { overflow: auto; border: 1px solid #ccc; }
	.photo-box img { display: block; max-width: none; }
</style>
