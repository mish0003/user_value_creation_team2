<script lang="ts">
	import { tick } from 'svelte';

	// A button that asks to confirm on the button itself instead of a browser dialog:
	// the first click shows the confirmation text with "Confirm …" and "Cancel", the second click runs the action.
	// Works with the keyboard: Enter/Space on each button, Escape cancels, and focus moves to the confirm button.
	let {
		label,
		confirmLabel,
		busyLabel,
		confirmText,
		busy = false,
		variant = 'primary',
		onconfirm
	}: {
		label: string;
		confirmLabel: string;
		busyLabel: string;
		confirmText: string;
		busy?: boolean;
		variant?: 'primary' | 'quiet';
		onconfirm: () => void | Promise<void>;
	} = $props();

	let asking = $state(false);
	let confirmButton = $state<HTMLButtonElement | null>(null);
	let startButton = $state<HTMLButtonElement | null>(null);

	async function ask() {
		asking = true;
		await tick();
		confirmButton?.focus();
	}

	async function cancel() {
		asking = false;
		await tick();
		startButton?.focus();
	}

	async function confirm() {
		asking = false;
		// Keep the keyboard focus on the (now busy) button while the action runs
		await tick();
		startButton?.focus();
		await onconfirm();
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			cancel();
		}
	}
</script>

{#if asking}
	<div
		class="grid w-full gap-2 rounded-md border border-line-strong bg-white p-2.5 {variant === 'quiet' ? 'text-xs' : 'text-sm'}"
		role="group"
		aria-label={label}
	>
		<p class="text-ink">{confirmText}</p>
		<div class="flex flex-wrap gap-2">
			<button
				type="button"
				bind:this={confirmButton}
				class={variant === 'quiet' ? 'btn-secondary px-2.5 py-1 text-xs' : 'btn-primary'}
				onclick={confirm}
				{onkeydown}
			>
				{confirmLabel}
			</button>
			<button type="button" class="btn-secondary {variant === 'quiet' ? 'px-2.5 py-1 text-xs' : ''}" onclick={cancel} {onkeydown}>
				Cancel
			</button>
		</div>
	</div>
{:else}
	<button
		type="button"
		bind:this={startButton}
		class={variant === 'quiet' ? 'btn-quiet' : 'btn-primary'}
		onclick={ask}
		disabled={busy}
	>
		{busy ? busyLabel : label}
	</button>
{/if}
