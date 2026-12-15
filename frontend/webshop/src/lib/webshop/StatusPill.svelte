<script lang="ts">
	import type { OrderTracking } from './orders';
	import { exceptionLabels, statusLabel } from './status';

	// US-WS-10: the control tower's status as a coloured label, with any open problems under it
	let { tracking }: { tracking: OrderTracking } = $props();

	const problems = $derived(exceptionLabels(tracking));
	const tone = $derived(
		!tracking.available
			? 'bg-surface text-ink-soft'
			: problems.length > 0
				? 'bg-danger-soft text-danger'
				: tracking.status === 'delivered'
					? 'bg-success-soft text-success'
					: 'bg-brand-soft text-brand'
	);
</script>

<span class="inline-flex flex-col items-start gap-1">
	<span class={['rounded px-2 py-0.5 text-sm font-medium', tone]}>
		{statusLabel(tracking)}
	</span>
	{#each problems as problem (problem)}
		<span class="text-xs font-medium text-danger">{problem}</span>
	{/each}
</span>
