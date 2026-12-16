<script lang="ts">
	import { photoSrc } from './photos';

	// US-WS-05: the photo and/or text of one order line, as a small preview
	let { photoFile = null, text = null }: { photoFile?: string | null; text?: string | null } = $props();
</script>

{#if photoFile || text}
	<span class="mt-2 inline-flex items-center gap-2.5 rounded-lg bg-surface py-1.5 pr-3 pl-1.5 text-sm">
		{#if photoFile}
			<img
				src={photoSrc(photoFile)}
				alt="Printed on this product"
				width="40"
				height="40"
				loading="lazy"
				class="size-10 rounded-md object-cover"
			/>
		{/if}
		{#if text}
			<span class="text-ink italic">“{text}”</span>
		{:else}
			<span class="text-ink-soft">Your photo</span>
		{/if}
	</span>
{/if}
