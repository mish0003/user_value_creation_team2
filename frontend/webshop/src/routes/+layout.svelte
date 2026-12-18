<script lang="ts">
	import '../app.css';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { logout } from '#lib/webshop/auth.js';
	import { session } from '#lib/webshop/session.svelte.js';
	import { cart } from '#lib/webshop/cart.svelte.js';

	let { children } = $props();

	const isBusiness = $derived(session.customer?.customer_type === 'B2B');

	// US-WS-02: the web shop ends the session (the token stops working), then the browser forgets it
	async function logOut() {
		const token = session.token;
		session.end();
		await logout(token);
		await goto('/');
	}

	function isCurrent(path: string): boolean {
		return path === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(path);
	}
</script>

<div class="flex min-h-dvh flex-col">
	<!-- What the shop promises, or for a business customer, which company they order for -->
	<div class={['text-xs font-medium', isBusiness ? 'bg-brand text-white' : 'bg-accent text-brand']}>
		<div class="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-8 gap-y-1 px-5 py-2 sm:justify-between sm:px-8">
			{#if session.customer && isBusiness}
				<p>Business account · ordering for <strong class="font-bold">{session.customer.company_name ?? 'your company'}</strong></p>
				<p class="hidden sm:block">A different photo or text per line</p>
			{:else}
				<p>Your own photo or text on every gift</p>
				<p class="hidden sm:block">Delivered within 5 working days</p>
			{/if}
		</div>
	</div>

	<header class="sticky top-0 z-20 border-b border-line bg-white">
		<div class="mx-auto flex max-w-6xl items-center gap-8 px-5 py-4 sm:px-8">
			<a href="/" class="text-2xl font-extrabold tracking-tight text-ink no-underline hover:no-underline" aria-label="GIFTS-4-U, home">
				GIFTS<span class="text-brand">-4-</span>U
			</a>

			<nav aria-label="Shop" class="hidden items-center gap-6 sm:flex">
				{#each [{ href: '/', label: 'Gifts' }, { href: '/orders', label: 'My orders' }] as item (item.href)}
					<a
						href={item.href}
						aria-current={isCurrent(item.href) ? 'page' : undefined}
						class="border-b-2 border-transparent py-1 text-sm font-medium text-ink no-underline hover:border-ink/30 hover:no-underline aria-[current=page]:border-brand"
					>
						{item.label}
					</a>
				{/each}
			</nav>

			<nav aria-label="Account" class="ml-auto flex items-center gap-4 sm:gap-5">
				{#if session.customer}
					<span class="hidden text-sm md:block">{session.customer.first_name} {session.customer.last_name}</span>
					<button type="button" class="cursor-pointer text-sm font-medium text-ink-soft hover:text-ink hover:underline" onclick={logOut}>Log out</button>
				{:else}
					<a href="/login" class="text-sm font-medium text-ink no-underline hover:underline">Log in</a>
					<a href="/register" class="hidden text-sm font-medium text-ink no-underline hover:underline sm:inline">Register</a>
				{/if}

				<a href="/order" class="btn-primary px-4" aria-label="Your order, {cart.itemCount} items">
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" class="size-4" aria-hidden="true">
						<path d="M6 7h12l-1 13H7L6 7Z" stroke-linejoin="round" />
						<path d="M9 7a3 3 0 0 1 6 0" stroke-linecap="round" />
					</svg>
					<span>Your order</span>
					<span class="tabular-nums">({cart.itemCount})</span>
				</a>
			</nav>
		</div>

		<nav aria-label="Shop (mobile)" class="flex gap-6 border-t border-line px-5 sm:hidden">
			{#each [{ href: '/', label: 'Gifts' }, { href: '/orders', label: 'My orders' }] as item (item.href)}
				<a
					href={item.href}
					aria-current={isCurrent(item.href) ? 'page' : undefined}
					class="border-b-2 border-transparent py-2.5 text-sm font-medium text-ink no-underline aria-[current=page]:border-brand"
				>
					{item.label}
				</a>
			{/each}
		</nav>
	</header>

	<main class="mx-auto w-full max-w-6xl flex-1 px-5 py-8 sm:px-8 sm:py-10">
		{@render children()}
	</main>

	<footer class="bg-brand text-white">
		<div class="mx-auto grid max-w-6xl gap-6 px-5 py-10 text-sm sm:grid-cols-3 sm:px-8">
			<div>
				<p class="text-lg font-extrabold tracking-tight">GIFTS<span class="text-accent">-4-</span>U</p>
				<p class="mt-2 text-white/80">Mugs, T-shirts and stuffed animals with your own photo or text.</p>
			</div>
			<div>
				<p class="font-semibold">Shop</p>
				<ul class="mt-2 grid gap-1.5">
					<li><a href="/" class="text-white/80 hover:text-white">All gifts</a></li>
					<li><a href="/order" class="text-white/80 hover:text-white">Your order</a></li>
				</ul>
			</div>
			<div>
				<p class="font-semibold">Account</p>
				<ul class="mt-2 grid gap-1.5">
					<li><a href="/orders" class="text-white/80 hover:text-white">My orders</a></li>
					{#if !session.customer}<li><a href="/register" class="text-white/80 hover:text-white">Create an account</a></li>{/if}
				</ul>
			</div>
		</div>
	</footer>
</div>
