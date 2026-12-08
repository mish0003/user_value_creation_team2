<script lang="ts">
	import { photoSrc } from './photos';

	// US-WS-05: the photo and/or text of one order line, as a small preview
	let { photoFile = null, text = null }: { photoFile?: string | null; text?: string | null } = $props();
</script>

{#if photoFile || text}
	<span class="personalisation">
		{#if photoFile}
			<img src={photoSrc(photoFile)} alt="Printed on this product" width="48" height="48" loading="lazy" />
		{/if}
		{#if text}
			<span class="text">“{text}”</span>
		{/if}
	</span>
{/if}

<style>
	.personalisation {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		margin-top: 0.25rem;
	}

	img {
		width: 48px;
		height: 48px;
		object-fit: cover;
		border-radius: 4px;
		border: 1px solid #ddd;
	}

	.text {
		font-style: italic;
		color: #333;
	}
</style>
