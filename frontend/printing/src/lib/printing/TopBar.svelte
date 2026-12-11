<script lang="ts">
	import type { QueueCounts } from './printJobs';

	// #280: the dark bar on top of every page: the PRINTZ logo and, on the queue, the live numbers.
	// An operator sees at a glance: how much is left, what is running, how much is done, and if anything is wrong.
	let { counts = null, subtitle = '' }: { counts?: QueueCounts | null; subtitle?: string } = $props();
</script>

<header class="top">
	<a class="logo" href="/" aria-label="PRINTZ – back to the print queue">PRINT<span>Z</span></a>
	{#if subtitle}<span class="subtitle">{subtitle}</span>{/if}

	{#if counts}
		<dl class="numbers">
			<div><dt>To print</dt><dd>{counts.toPrint}</dd></div>
			<div><dt>Printing</dt><dd>{counts.printing}</dd></div>
			<div><dt>Printed today</dt><dd>{counts.printedToday}</dd></div>
			<!-- Only red when there really is a problem -->
			<div class:alert={counts.problems > 0}><dt>Problem</dt><dd>{counts.problems}</dd></div>
		</dl>
	{/if}
</header>

<style>
	.top {
		background: var(--ink);
		color: #fff;
		padding: 14px 32px;
		display: flex;
		align-items: center;
		gap: 24px;
	}
	.logo {
		color: #fff;
		text-decoration: none;
		font-weight: 900;
		font-size: 20px;
		letter-spacing: 0.12em;
	}
	.logo span {
		color: #fbbf24;
	}
	.subtitle {
		white-space: nowrap;
		opacity: 0.75;
		font-size: 13px;
	}
	.numbers {
		display: flex;
		margin: 0 0 0 auto;
	}
	/* 4 equal tiles in one straight row: the number centred on top, the name under it, a thin line between */
	.numbers div {
		display: flex;
		flex-direction: column-reverse;
		align-items: center;
		width: 128px;
		padding: 0 8px;
		border-left: 1px solid rgba(255, 255, 255, 0.15);
	}
	.numbers div:first-child {
		border-left: 0;
	}
	dt {
		opacity: 0.75;
		font-size: 12px;
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}
	dd {
		margin: 0;
		font-size: 24px;
		font-weight: 700;
		line-height: 1.1;
		font-variant-numeric: tabular-nums;
	}
	.alert dd {
		color: #fca5a5;
	}
</style>
