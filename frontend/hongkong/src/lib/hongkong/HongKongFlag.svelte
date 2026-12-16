<script lang="ts">
	// The Hong Kong flag as the logo of the supplier portal: a white five-petal bauhinia on red,
	// with a red star and a red line in every petal. Drawn as one SVG, so it stays sharp at any size.
	// flowerOnly draws just the white flower, for the faint watermark in the page header band.
	// Always decorative (aria-hidden): the supplier name is written next to it.
	let { flowerOnly = false, class: className = '' }: { flowerOnly?: boolean; class?: string } = $props();

	const PETAL = 'M0 0C-1.9-1.1-3.4-3.4-2.5-5.5C-1.7-7.1 1.1-7 2-5.6C1-4.6 .5-2.6 0 0Z';
	const STAMEN = 'M0 0Q-.9-2.2-.55-3.75';

	// A five-pointed star around (x, y), as SVG polygon points
	function star(x: number, y: number, outer: number, inner: number): string {
		return Array.from({ length: 10 }, (_, i) => {
			const radius = i % 2 === 0 ? outer : inner;
			const angle = (Math.PI / 5) * i - Math.PI / 2;
			return `${(x + radius * Math.cos(angle)).toFixed(3)},${(y + radius * Math.sin(angle)).toFixed(3)}`;
		}).join(' ');
	}

	const STAR = star(-0.55, -4.5, 0.75, 0.3);
	const PETAL_ANGLES = [0, 72, 144, 216, 288];
</script>

<svg
	class={className}
	viewBox={flowerOnly ? '-7.5 -7.5 15 15' : '0 0 30 20'}
	aria-hidden="true"
	focusable="false"
	xmlns="http://www.w3.org/2000/svg"
>
	{#if !flowerOnly}
		<rect width="30" height="20" rx="2.4" fill="#c8102e" />
	{/if}
	<g transform={flowerOnly ? 'rotate(-8)' : 'translate(15 10) rotate(-8)'}>
		{#each PETAL_ANGLES as angle (angle)}
			<g transform="rotate({angle})">
				<path d={PETAL} fill="#ffffff" />
				{#if !flowerOnly}
					<path d={STAMEN} fill="none" stroke="#c8102e" stroke-width=".22" stroke-linecap="round" />
					<polygon points={STAR} fill="#c8102e" />
				{/if}
			</g>
		{/each}
	</g>
</svg>
