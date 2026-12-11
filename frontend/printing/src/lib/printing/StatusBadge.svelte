<script lang="ts">
	import type { Badge } from './statusBadge';

	// #280: one status as a badge: icon + text, colour only for problems (see statusBadge.ts)
	let { badge }: { badge: Badge } = $props();
</script>

<span class="badge {badge.tone}">
	<!-- The icon only repeats the text, so screen readers skip it -->
	<svg viewBox="0 0 24 24" aria-hidden="true" class:spin={badge.icon === 'in-progress'}>
		{#if badge.icon === 'waiting'}
			<!-- hourglass -->
			<path d="M6 2h12M6 22h12M7 2c0 5 5 6 5 10s-5 5-5 10M17 2c0 5-5 6-5 10s5 5 5 10" />
		{:else if badge.icon === 'ready'}
			<!-- printer -->
			<path d="M6 9V2h12v7" /><rect x="3" y="9" width="18" height="8" rx="2" /><path d="M6 14h12v8H6z" />
		{:else if badge.icon === 'in-progress'}
			<!-- half-filled circle -->
			<circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 1 0 18z" class="filled" />
		{:else if badge.icon === 'check'}
			<circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" />
		{:else if badge.icon === 'warning'}
			<!-- warning triangle -->
			<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4M12 17h.01" />
		{:else if badge.icon === 'reprint'}
			<!-- circular arrow -->
			<path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" />
		{:else}
			<circle cx="12" cy="12" r="4" class="filled" />
		{/if}
	</svg>
	{badge.label}
</span>

<style>
	/* Colours with fallbacks, so the badge also works before the design base (CSS variables) is loaded.
	   All text colours have a contrast of at least 4.5:1 on their background (Primer StateLabel rule). */
	.badge {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 5px 11px;
		border-radius: 8px;
		border: 1px solid var(--neutral-line, #c9ced8);
		background: var(--neutral-bg, #f1f3f6);
		color: var(--neutral-text, #374151);
		font-weight: 700;
		font-size: 13px;
		line-height: 1.2;
		white-space: nowrap;
	}
	svg {
		width: 16px;
		height: 16px;
		flex: none;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.filled {
		fill: currentColor;
	}
	/* Printed: still calm grey, only the check is green */
	.done svg {
		color: var(--done, #15803d);
	}
	.danger {
		background: var(--danger-bg, #fdeceb);
		color: var(--danger-text, #9b1c1c);
		border-color: var(--danger-line, #f5b5b0);
	}
	.attention {
		background: var(--attention-bg, #fff3dc);
		color: var(--attention-text, #7c3d00);
		border-color: var(--attention-line, #f6cf8c);
	}
	/* "Started" turns slowly, so the operator sees the machine is working; not for people who turn motion off */
	.spin {
		animation: spin 2.4s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.spin {
			animation: none;
		}
	}
</style>
