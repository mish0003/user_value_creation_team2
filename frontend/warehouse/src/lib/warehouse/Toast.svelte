<script lang="ts">
	import type { SentToPrintOutcome } from './stock.js';

	// The result of the last action, fixed at the top right (below the header) so the page never jumps.
	// It stays until it is closed; errors are announced as an alert, the rest as a status.
	let { outcome, onclose }: { outcome: SentToPrintOutcome | null; onclose: () => void } = $props();

	const styles = { success: 'notice-success', warning: 'notice-warning', error: 'notice-error' } as const;
	const titles = { success: 'Done', warning: 'Done, with a warning', error: 'Not done' } as const;
</script>

{#if outcome}
	<div
		class="fixed top-24 right-4 z-50 flex w-[min(28rem,calc(100vw-2rem))] items-start gap-3 shadow-lg {styles[outcome.kind]}"
		role={outcome.kind === 'error' ? 'alert' : 'status'}
	>
		<div class="grid flex-1 gap-0.5">
			<strong class="text-sm">{titles[outcome.kind]}</strong>
			<span>{outcome.message}</span>
		</div>
		<button type="button" class="btn-quiet -mt-0.5 -mr-1.5 text-current" onclick={onclose} aria-label="Close message">
			✕
		</button>
	</div>
{/if}
