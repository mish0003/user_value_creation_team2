<script lang="ts">
	// The product photo, or a plain placeholder when there is none (see productImage in catalogue.ts)
	let { src = null, alt, size = 'card' }: { src?: string | null; alt: string; size?: 'card' | 'thumb' } = $props();

	const box = $derived(size === 'card' ? 'aspect-[4/3] w-full rounded-md' : 'size-16 shrink-0 rounded-md sm:size-20');
</script>

{#if src}
	<img {src} {alt} loading="lazy" class={['bg-surface object-cover', box]} />
{:else}
	<div role="img" aria-label="{alt} (no photo yet)" class={['grid place-items-center bg-surface text-ink-soft/50', box]}>
		<svg
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="1.25"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
			class={size === 'card' ? 'size-9' : 'size-6'}
		>
			<rect x="3" y="4" width="18" height="16" rx="2" />
			<circle cx="9" cy="10" r="1.75" />
			<path d="m21 16-5-5-9 9" />
		</svg>
	</div>
{/if}
