<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import HongKongFlag from '#lib/hongkong/HongKongFlag.svelte';

	let { children } = $props();

	// The purchase order pages belong to "Purchase orders" in the menu
	const NAV = [
		{ href: '/', label: 'Purchase orders', matches: (path: string) => path === '/' || path.startsWith('/purchase-orders') },
		{ href: '/settings', label: 'Lead time setting', matches: (path: string) => path.startsWith('/settings') }
	];
</script>

<a class="hk-skip" href="#main">Skip to content</a>

<div class="hk-app">
	<div class="hk-topbar">
		<div class="hk-wrap">
			<span>Blank gifts made in Hong Kong</span>
			<span>Shipped by DHL to the Gifts-4-U warehouse in Middelburg, NL</span>
		</div>
	</div>

	<header class="hk-header">
		<div class="hk-wrap">
			<a class="hk-brand" href="/">
				<HongKongFlag class="hk-logo" />
				<span class="hk-brand-name">
					<strong>Hong Kong Supplier</strong>
					<span><span lang="zh-HK">香港供應商</span> · Supplier portal</span>
				</span>
			</a>
			<nav class="hk-nav" aria-label="Main">
				<ul>
					{#each NAV as item (item.href)}
						<li>
							<a href={item.href} aria-current={item.matches(page.url.pathname) ? 'page' : undefined}>{item.label}</a>
						</li>
					{/each}
				</ul>
			</nav>
		</div>
	</header>

	<main id="main" class="hk-main hk-wrap" tabindex="-1">
		{@render children()}
	</main>

	<footer class="hk-footer">
		<div class="hk-wrap">
			<span>Hong Kong Supplier · blank mugs, T-shirts and stuffed animals for Gifts-4-U</span>
			<span>Purchase orders refresh by themselves every 5 seconds</span>
		</div>
	</footer>
</div>
