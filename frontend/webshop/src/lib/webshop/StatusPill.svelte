<script lang="ts">
	import type { OrderTracking } from './orders';
	import { exceptionLabels, statusLabel, statusStep, STATUS_STEPS } from './status';

	// US-WS-10: the control tower's status as an icon with text, with any open problems under it
	let { tracking }: { tracking: OrderTracking } = $props();

	const problems = $derived(exceptionLabels(tracking));
	const step = $derived(statusStep(tracking));
	const kind = $derived(
		step === -1 ? 'unknown' : problems.length > 0 ? 'problem' : step === STATUS_STEPS.length - 1 ? 'delivered' : 'busy'
	);
	const colour = { unknown: 'text-ink-soft', problem: 'text-danger', delivered: 'text-success', busy: 'text-moving' };
	const icon = {
		unknown: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7.5V12l3 2',
		problem: 'M12 4 2.8 20h18.4L12 4ZM12 10v5M12 17.5v.2',
		delivered: 'm4.5 12.5 5 5L20 7',
		busy: 'M2.5 6.5h11v10h-11zM13.5 10h4l4 3.5v3h-8zM6.5 19a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM17 19a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z'
	};
</script>

<span class="inline-flex flex-col items-start gap-1">
	<span class={['inline-flex items-center gap-2 font-semibold', colour[kind]]}>
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="size-5 shrink-0" aria-hidden="true">
			<path d={icon[kind]} />
		</svg>
		{statusLabel(tracking)}
	</span>
	{#each problems as problem (problem)}
		<span class="text-sm text-danger">{problem}</span>
	{/each}
</span>
