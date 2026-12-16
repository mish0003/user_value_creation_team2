<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { SentToPrintOutcome } from './stock.js';

	// The result of the last action, fixed at the bottom right so the page never jumps.
	// Success closes by itself after a few seconds; warnings and errors stay until they are closed.
	// The timer waits while the mouse is over the message or the keyboard focus is in it.
	let { outcome, onclose }: { outcome: SentToPrintOutcome | null; onclose: () => void } = $props();

	const AUTO_CLOSE_MS = 6000;
	const titleColours = { success: 'text-ink', warning: 'text-danger', error: 'text-danger' } as const;
	const titles = { success: 'Done', warning: 'Done, with a warning', error: 'Not done' } as const;

	// The text in the screen reader regions below. They are always on the page and only their text changes,
	// so screen readers read every new message out; the text is emptied first, so the same message twice is read again.
	let announced = $state<SentToPrintOutcome | null>(null);
	let hovered = false;
	let focused = false;
	let closeTimer: ReturnType<typeof setTimeout> | undefined;
	let announceTimer: ReturnType<typeof setTimeout> | undefined;

	function startCloseTimer() {
		clearTimeout(closeTimer);
		if (outcome?.kind === 'success' && !hovered && !focused) {
			closeTimer = setTimeout(onclose, AUTO_CLOSE_MS);
		}
	}

	$effect(() => {
		const next = outcome;
		clearTimeout(announceTimer);
		announced = null;
		// The mouse or focus cannot still be on a message that is gone
		if (!next) hovered = focused = false;
		if (next) announceTimer = setTimeout(() => (announced = next), 50);
		startCloseTimer();
	});

	onDestroy(() => {
		clearTimeout(closeTimer);
		clearTimeout(announceTimer);
	});

	function pause() {
		clearTimeout(closeTimer);
	}
</script>

<div class="sr-only" role="status" aria-live="polite" aria-atomic="true">
	{#if announced && announced.kind !== 'error'}{titles[announced.kind]}: {announced.message}{/if}
</div>
<div class="sr-only" role="alert" aria-atomic="true">
	{#if announced?.kind === 'error'}{titles.error}: {announced.message}{/if}
</div>

{#if outcome}
	<div
		class="fixed right-4 bottom-4 z-50 flex w-[min(28rem,calc(100vw-2rem))] items-start gap-3 rounded border border-line-strong bg-white px-3.5 py-2.5 text-sm text-ink shadow-md"
		role="group"
		aria-label={titles[outcome.kind]}
		onmouseenter={() => ((hovered = true), pause())}
		onmouseleave={() => ((hovered = false), startCloseTimer())}
		onfocusin={() => ((focused = true), pause())}
		onfocusout={() => ((focused = false), startCloseTimer())}
	>
		<div class="grid flex-1 gap-0.5">
			<strong class={titleColours[outcome.kind]}>{titles[outcome.kind]}</strong>
			<span>{outcome.message}</span>
		</div>
		<button type="button" class="btn-quiet -mr-1.5" onclick={onclose} aria-label="Close message">
			Close
		</button>
	</div>
{/if}
