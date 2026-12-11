<script lang="ts">
	// US-PR-04: open a print job and view the photo and text, so the operator prints exactly what was ordered
	import { onDestroy, onMount } from 'svelte';
	import { page } from '$app/state';
	import {
		loadPrintJob,
		loadPhoto,
		releasePhoto,
		photoFileName,
		PRINT_CHECKLIST,
		isChecklistDone,
		photoQualityBadge,
		NO_PHOTO_MESSAGE,
		NO_TEXT_MESSAGE,
		type PrintJobDetail,
		type PhotoResult
	} from '#lib/printing/printJobDetail.js';
	import {
		startPrinting,
		markPrinted,
		canStartPrinting,
		type MarkPrintedOutcome
	} from '#lib/printing/printJobs.js';
	import TopBar from '#lib/printing/TopBar.svelte';
	import StatusBadge from '#lib/printing/StatusBadge.svelte';
	import { statusBadge, reprintBadge } from '#lib/printing/statusBadge.js';

	const printJobId = Number(page.params.id);

	let printJob = $state<PrintJobDetail | null>(null);
	let photo = $state<PhotoResult | null>(null);
	let errorMessage = $state('');
	// True after the operator left the page
	let pageClosed = false;

	// #280: the buttons on this page
	let outcome = $state<MarkPrintedOutcome | null>(null);
	let isBusy = $state(false);
	let tickedPoints = $state<string[]>([]);

	// #280: the real size of the photo (known after it loaded), and Fit or 100% view
	let photoSize = $state<{ width: number; height: number } | null>(null);
	let isFitView = $state(true);

	function readPhotoSize(event: Event) {
		const image = event.currentTarget as HTMLImageElement;
		photoSize = { width: image.naturalWidth, height: image.naturalHeight };
	}

	// Review of #236 (Mikolay): free the photo memory when the operator leaves the page
	onDestroy(() => {
		pageClosed = true;
		releasePhoto(photo);
	});

	onMount(async () => {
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

	// #280: Start or Printed from this page; shows the result and loads the new status.
	// finally: the button is always freed again, like in the queue (review of #228).
	async function runAction(action: (job: PrintJobDetail) => Promise<MarkPrintedOutcome>) {
		if (!printJob) return;
		isBusy = true;
		try {
			outcome = await action(printJob);
			printJob = await loadPrintJob(printJobId);
			tickedPoints = [];
		} catch {
			outcome = { kind: 'error', message: 'Could not load the new status. Please reload the page.' };
		} finally {
			isBusy = false;
		}
	}
</script>

<TopBar subtitle="Print job" />

<div class="page">
	<p><a href="/">← Back to the print queue</a></p>

	{#if errorMessage}
		<p role="alert">Could not load the print job: {errorMessage}</p>
	{:else if !printJob}
		<p>Loading…</p>
	{:else}
		<header class="title">
			<h1 class="mono">{printJob.print_number}</h1>
			{#if printJob.is_reprint}<StatusBadge badge={reprintBadge(printJob.reprint_number)} />{/if}
			<StatusBadge badge={statusBadge(printJob.status, printJob.status_label)} />
			<!-- #280: the A6 ticket that goes with the product to the packing table -->
			<a class="ticket-link" href="/print-jobs/{printJobId}/ticket">Print ticket</a>
		</header>

		{#if outcome}
			<p class="outcome {outcome.kind}">{outcome.message}</p>
		{/if}

		<!-- #280: the photo on the left, everything to check and do on the right -->
		<div class="layout">
			<section class="card" aria-labelledby="photo-title">
				<h2 id="photo-title">Photo</h2>
				{#if !printJob.has_photo}
					<p>{NO_PHOTO_MESSAGE}</p>
				{:else if !photo}
					<p>Loading the photo…</p>
				{:else if !photo.ok}
					<p role="alert">Photo not available yet. {photo.message}</p>
				{:else}
					<div class="photo-tools">
						{#if photoSize}<StatusBadge badge={photoQualityBadge(photoSize.width, photoSize.height)} />{/if}
						<!-- Fit shows the whole photo; 100% shows the real pixels, to check if it is sharp -->
						<button aria-pressed={!isFitView} onclick={() => (isFitView = !isFitView)}>
							{isFitView ? 'Show at 100%' : 'Fit to screen'}
						</button>
						<a href={photo.url} download={photoFileName(printJob, photo.contentType)}>Download photo</a>
					</div>
					<!-- At 100% the photo is not made smaller; scroll when it is bigger than the screen -->
					<div class="photo-box" class:fit={isFitView}>
						<img src={photo.url} alt="Customer photo for {printJob.print_number}" onload={readPhotoSize} />
					</div>
				{/if}
			</section>

			<div class="side">
				<section class="card" aria-labelledby="order-title">
					<h2 id="order-title">Order</h2>
					<dl>
						<dt>Order</dt>
						<dd><span class="mono">{printJob.order_number}</span>, line {printJob.line_number}</dd>
						<dt>Product</dt>
						<dd>{printJob.product_type} (<span class="mono">{printJob.sku}</span>)</dd>
						<dt>Size</dt>
						<dd>{printJob.size ?? 'one size'}</dd>
						<dt>Quantity</dt>
						<dd>{printJob.quantity}</dd>
					</dl>
				</section>

				<section class="card" aria-labelledby="text-title">
					<h2 id="text-title">Text</h2>
					{#if printJob.text === null}
						<p>{NO_TEXT_MESSAGE}</p>
					{:else}
						<!-- pre-wrap keeps the spaces and line breaks exactly as the customer typed them -->
						<p class="customer-text">{printJob.text}</p>
					{/if}
				</section>

				<!-- #280: the next step for this job; the queue has the same buttons -->
				{#if canStartPrinting(printJob)}
					<section class="card">
						<button class="primary big" onclick={() => runAction(startPrinting)} disabled={isBusy}>
							Start printing
						</button>
					</section>
				{:else if printJob.status === 'started'}
					<section class="card" aria-labelledby="check-title">
						<h2 id="check-title">Check before shipping</h2>
						<!-- The Printed button only works when every point is ticked, so a wrong print is not shipped -->
						<div class="checklist">
							{#each PRINT_CHECKLIST as point (point)}
								<label class="check">
									<input type="checkbox" value={point} bind:group={tickedPoints} />
									{point}
								</label>
							{/each}
						</div>
						<button
							class="primary big"
							onclick={() => runAction(markPrinted)}
							disabled={isBusy || !isChecklistDone(tickedPoints)}
						>
							Printed / ready to ship
						</button>
					</section>
				{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.title {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
		margin-bottom: 16px;
	}

	.title h1 {
		margin: 0;
	}

	/* pushed to the right end of the title row */
	.ticket-link {
		margin-left: auto;
		font-weight: 600;
	}

	/* Photo wide on the left, the info cards on the right */
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 360px;
		gap: 16px;
		align-items: start;
	}

	.side {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.card h2 {
		margin-top: 0;
	}

	dl {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 6px 16px;
		margin: 0;
	}

	dt {
		color: var(--muted);
	}

	dd {
		margin: 0;
	}

	.customer-text {
		white-space: pre-wrap;
		margin: 0;
		padding: 10px 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-small);
		background: var(--neutral-bg);
		font-size: 18px;
	}

	.photo-box {
		overflow: auto;
		max-height: 70vh;
		border: 1px solid var(--border);
		border-radius: var(--radius-small);
	}

	.photo-box img {
		display: block;
		max-width: none;
	}

	/* Fit: the whole photo fits in the card, nothing to scroll */
	.photo-box.fit img {
		max-width: 100%;
		max-height: 70vh;
		margin: 0 auto;
	}

	.photo-tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
		margin-bottom: 12px;
	}

	.check {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 0;
	}

	.check input {
		width: 18px;
		height: 18px;
	}

	.checklist {
		margin-bottom: 12px;
	}

	button.big {
		width: 100%;
		font-size: 17px;
		padding: 14px 20px;
	}

	.outcome {
		padding: 12px 16px;
		border-radius: var(--radius-small);
	}

	.outcome.success {
		background: var(--done-bg);
		color: var(--done);
	}

	.outcome.warning {
		background: var(--attention-bg);
		color: var(--attention-text);
	}

	.outcome.error {
		background: var(--danger-bg);
		color: var(--danger-text);
	}
</style>
