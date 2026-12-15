<script lang="ts">
	import { tick } from 'svelte';
	import { COLOURS, SIZES, skuItems, swatchFor, type Blank } from './blanks.js';
	import { newBlankError, skuFor, type NewBlankInput } from './catalog.js';
	import { MAX_PRODUCTION_UNITS } from './production.js';
	import { checkPhotoFile, photoSrc, uploadPhoto } from './photos.js';

	// "New product": a window where the supplier adds a new size or colour of a product it makes (e.g. a large white
	// T-shirt) or a whole new product (e.g. a key chain). The SKU code is shown while filling in the form.
	// A photo is uploaded to the Hong Kong service as soon as it is chosen, like the web shop does with customer photos.
	// A native <dialog>, like "Produce more": Escape and Cancel close it.
	let {
		open,
		catalog,
		onadd,
		onclose
	}: {
		open: boolean;
		catalog: Blank[];
		onadd: (input: NewBlankInput) => void;
		onclose: () => void;
	} = $props();

	let dialog = $state<HTMLDialogElement | null>(null);
	let firstField = $state<HTMLElement | null>(null);
	let kind = $state<'variant' | 'product'>('variant');
	let family = $state('');
	let name = $state('');
	let size = $state<string>('');
	let colour = $state<string>('');
	let produced = $state<number | null>(100);
	let showError = $state(false);
	// The uploaded photo: the file name the Hong Kong service gave it, or null
	let photo = $state<string | null>(null);
	let isUploading = $state(false);
	let photoError = $state('');
	let fileInput = $state<HTMLInputElement | null>(null);

	let input = $derived<NewBlankInput>(
		kind === 'variant'
			? { kind, family, size, colour, produced, photo }
			: { kind, name, size, colour, produced, photo }
	);
	let sku = $derived(skuFor(catalog, input));
	let error = $derived(newBlankError(catalog, input));
	let taken = $derived(sku !== null && skuItems(catalog).some(({ variant }) => variant.sku === sku));
	let productName = $derived(kind === 'variant' ? (catalog.find((blank) => blank.family === family)?.name ?? '') : name.trim());
	// Without an own photo, a new size shows the photo of its product
	let productImage = $derived(kind === 'variant' ? (catalog.find((blank) => blank.family === family)?.image ?? null) : null);

	async function choosePhoto() {
		const file = fileInput?.files?.[0];
		if (!file) return;
		photoError = checkPhotoFile(file) ?? '';
		if (!photoError) {
			isUploading = true;
			const outcome = await uploadPhoto(file);
			isUploading = false;
			if (outcome.ok) photo = outcome.fileName;
			else photoError = outcome.message;
		}
		// Choosing the same file again must start a new upload
		if (fileInput) fileInput.value = '';
	}

	// The first size and colour that product does not have yet, so the form starts with a free SKU
	function chooseFreeSizeAndColour() {
		const familyCode = kind === 'variant' ? family : 'SKU00';
		const used = new Set(skuItems(catalog).map(({ variant }) => variant.sku));
		const sizes = kind === 'variant' ? SIZES : [...SIZES].reverse(); // a new product starts as "One size"
		for (const sizeOption of sizes) {
			for (const colourOption of COLOURS) {
				if (!used.has(`${familyCode}${sizeOption.code}${colourOption.code}`)) {
					size = sizeOption.name;
					colour = colourOption.name;
					return;
				}
			}
		}
	}

	function start(newKind: 'variant' | 'product') {
		kind = newKind;
		showError = false;
		if (!catalog.some((blank) => blank.family === family)) family = catalog[0]?.family ?? '';
		chooseFreeSizeAndColour();
	}

	$effect(() => {
		if (!open || !dialog || dialog.open) return;
		name = '';
		produced = 100;
		photo = null;
		photoError = '';
		start('variant');
		dialog.showModal();
		void tick().then(() => firstField?.focus());
	});

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isUploading) return;
		if (error) {
			showError = true;
			return;
		}
		onadd(input);
		dialog?.close();
	}
</script>

<dialog bind:this={dialog} class="new-blank" aria-labelledby="new-blank-heading" {onclose}>
	<form onsubmit={submit} novalidate>
		<div class="head">
			<h2 id="new-blank-heading">New product</h2>
			<button type="button" class="close" aria-label="Close" onclick={() => dialog?.close()}>✕</button>
		</div>

		<fieldset class="kinds">
			<legend class="visually-hidden">What do you want to add?</legend>
			<label class:chosen={kind === 'variant'}>
				<input type="radio" name="kind" value="variant" checked={kind === 'variant'} onchange={() => start('variant')} />
				<strong>New size or colour</strong>
				<span>Of a product we already make</span>
			</label>
			<label class:chosen={kind === 'product'}>
				<input type="radio" name="kind" value="product" checked={kind === 'product'} onchange={() => start('product')} />
				<strong>New product</strong>
				<span>E.g. a key chain</span>
			</label>
		</fieldset>

		{#if kind === 'variant'}
			<label class="field">
				Product
				<select bind:this={firstField} bind:value={family} onchange={chooseFreeSizeAndColour}>
					{#each catalog as blank (blank.family)}
						<option value={blank.family}>{blank.name} ({blank.family})</option>
					{/each}
				</select>
			</label>
		{:else}
			<label class="field">
				Product name
				<input bind:this={firstField} bind:value={name} maxlength="40" placeholder="e.g. Key chain" autocomplete="off" />
			</label>
		{/if}

		<div class="pair">
			<label class="field">
				Size
				<select bind:value={size}>
					{#each SIZES as option (option.code)}
						<option value={option.name}>{option.name} ({option.code})</option>
					{/each}
				</select>
			</label>
			<label class="field">
				Colour
				<span class="colour-select">
					<span class="swatch" style="background: {swatchFor(colour) ?? 'transparent'}" aria-hidden="true"></span>
					<select bind:value={colour}>
						{#each COLOURS as option (option.code)}
							<option value={option.name}>{option.name} ({option.code})</option>
						{/each}
					</select>
				</span>
			</label>
		</div>

		<label class="field">
			Units to produce now
			<input type="number" min="0" max={MAX_PRODUCTION_UNITS} step="1" bind:value={produced} />
		</label>

		<div class="field">
			<span>Photo <span class="optional">optional</span></span>
			<div class="photo-picker">
				<div class="photo-preview">
					{#if photo}
						<img src={photoSrc(photo)} alt="Preview of {productName || 'the new product'}" />
					{:else if productImage}
						<img src={productImage} alt="" class="fallback" />
					{:else}
						<span aria-hidden="true">{productName.slice(0, 1) || '?'}</span>
					{/if}
				</div>
				<div class="photo-actions">
					<label class="upload hk-button secondary" class:busy={isUploading}>
						<input
							bind:this={fileInput}
							type="file"
							accept="image/jpeg,image/png"
							onchange={choosePhoto}
							disabled={isUploading}
							aria-describedby="photo-hint"
						/>
						{isUploading ? 'Uploading…' : photo ? 'Choose another photo' : 'Upload a photo'}
					</label>
					{#if photo}
						<button type="button" class="remove-photo" onclick={() => (photo = null)}>Remove photo</button>
					{/if}
					<span id="photo-hint" class="hint">
						JPEG or PNG, at most 10 MB.
						{#if kind === 'variant' && !photo && productName}Without one, the {productName.toLowerCase()} photo is used.{/if}
					</span>
					{#if photoError}<span class="photo-error" role="alert">{photoError}</span>{/if}
				</div>
			</div>
		</div>

		<!-- The SKU the form will create, so the supplier sees the code before adding it -->
		<div class="preview" class:taken aria-live="polite">
			<span class="sku">{sku ?? 'SKU—'}</span>
			<span>
				{productName || 'New product'}, {size} · {colour}
				{#if taken}<em>already in the catalog</em>{:else if sku}<em class="free">new SKU</em>{/if}
			</span>
		</div>

		{#if showError && error}
			<p class="error-text" role="alert">{error}</p>
		{/if}

		<div class="buttons">
			<button type="submit" disabled={isUploading}>Add to catalog</button>
			<button type="button" class="hk-button secondary" onclick={() => dialog?.close()}>Cancel</button>
		</div>
	</form>
</dialog>

<style>
	.new-blank {
		width: min(32rem, calc(100vw - 2rem));
		padding: 0;
		border: 0;
		border-top: 4px solid var(--hk-red);
		border-radius: 14px;
		background: #fff;
		color: var(--hk-ink);
		box-shadow: 0 20px 60px rgb(0 0 0 / 0.3);
	}

	.new-blank::backdrop {
		background: rgb(34 27 23 / 0.5);
	}

	form {
		display: grid;
		gap: 1rem;
		padding: 1.25rem 1.5rem 1.4rem;
	}

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.new-blank .head h2 {
		margin: 0;
		font-size: 20px;
	}

	.head .close {
		padding: 0.3rem 0.55rem;
		border-color: transparent;
		background: transparent;
		color: var(--hk-muted);
	}

	.head .close:hover:not(:disabled) {
		border-color: transparent;
		background: var(--hk-page);
		color: var(--hk-ink);
	}

	/* The two choices as large cards; the radio button stays for the keyboard and screen readers */
	.kinds {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.6rem;
		margin: 0;
		padding: 0;
		border: 0;
	}

	.kinds label {
		position: relative;
		display: grid;
		gap: 0.1rem;
		padding: 0.7rem 0.8rem 0.7rem 2.2rem;
		border: 1px solid var(--hk-line);
		border-radius: 10px;
		cursor: pointer;
	}

	.kinds label.chosen {
		border-color: var(--hk-red);
		background: var(--hk-red-soft);
	}

	.kinds input {
		position: absolute;
		top: 0.85rem;
		left: 0.8rem;
		margin: 0;
		accent-color: var(--hk-red);
	}

	.kinds strong {
		font-size: 14px;
	}

	.kinds span {
		color: var(--hk-muted);
		font-size: 12.5px;
		font-weight: 400;
	}

	.field {
		display: grid;
		gap: 0.35rem;
	}

	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.75rem;
	}

	.colour-select {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.colour-select select {
		flex: 1;
		min-width: 0;
	}

	.swatch {
		flex: none;
		width: 1.1rem;
		height: 1.1rem;
		border: 1px solid rgb(0 0 0 / 0.25);
		border-radius: 50%;
	}

	.preview {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem 0.75rem;
		padding: 0.65rem 0.8rem;
		border: 1px dashed var(--hk-field);
		border-radius: 10px;
		background: var(--hk-page);
		font-size: 14px;
	}

	.preview.taken {
		border-color: #d58a12;
		background: #fff8ea;
	}

	.preview .sku {
		font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
		font-size: 15px;
		font-weight: 700;
	}

	.preview em {
		margin-left: 0.35rem;
		color: #7a4500;
		font-size: 12.5px;
		font-style: normal;
		font-weight: 700;
	}

	.preview em.free {
		color: #1b5e30;
	}

	.optional {
		color: var(--hk-muted);
		font-size: 12.5px;
		font-weight: 500;
	}

	.photo-picker {
		display: flex;
		align-items: center;
		gap: 0.9rem;
	}

	.photo-preview {
		display: grid;
		flex: none;
		place-items: center;
		width: 112px;
		aspect-ratio: 4 / 3;
		overflow: hidden;
		border: 1px solid var(--hk-line);
		border-radius: 8px;
		background: linear-gradient(135deg, var(--hk-cream), var(--hk-red-soft));
		color: var(--hk-red);
		font-size: 28px;
		font-weight: 800;
	}

	.photo-preview img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	/* The product photo that is used when no own photo is chosen: shown paler */
	.photo-preview img.fallback {
		opacity: 0.55;
	}

	.photo-actions {
		display: grid;
		justify-items: start;
		gap: 0.35rem;
	}

	/* The file input covers the button, so a click or Enter on it opens the file picker; the ring shows its focus */
	.upload {
		position: relative;
		overflow: hidden;
	}

	.upload input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
	}

	.upload:focus-within {
		outline: 3px solid var(--hk-red);
		outline-offset: 2px;
	}

	.upload.busy {
		opacity: 0.6;
	}

	.photo-actions .remove-photo {
		padding: 0;
		border: 0;
		background: none;
		color: var(--hk-muted);
		font-size: 12.5px;
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.photo-actions .remove-photo:hover:not(:disabled) {
		background: none;
		color: var(--hk-red-dark);
	}

	.hint {
		color: var(--hk-muted);
		font-size: 12.5px;
		font-weight: 400;
	}

	.photo-error {
		color: #b00020;
		font-size: 13px;
		font-weight: 600;
	}

	.error-text {
		margin: -0.25rem 0 0;
		color: #b00020;
		font-size: 14px;
		font-weight: 600;
	}

	.buttons {
		display: flex;
		gap: 0.5rem;
	}

	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}

	@media (max-width: 480px) {
		.kinds,
		.pair {
			grid-template-columns: 1fr;
		}
	}
</style>
