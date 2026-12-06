<script lang="ts">
	import { goto } from '$app/navigation';
	import { displayName, logout } from '#lib/webshop/auth.js';
	import { session } from '#lib/webshop/session.svelte.js';
	import { cart } from '#lib/webshop/cart.svelte.js';

	let { children } = $props();

	// US-WS-02: the web shop ends the session (the token stops working), then the browser forgets it
	async function logOut() {
		const token = session.token;
		session.end();
		await logout(token);
		await goto('/');
	}
</script>

<header>
	<a class="brand" href="/">GIFTS-4-U web shop</a>
	<nav aria-label="Shop">
		<a href="/">Products</a>
		<a href="/order">Your order ({cart.itemCount})</a>
		<a href="/orders">My orders</a>
	</nav>
	<nav aria-label="Account">
		{#if session.customer}
			<span>
				Logged in as <strong>{displayName(session.customer)}</strong>
				<span class="badge">{session.customer.customer_type}</span>
			</span>
			<button type="button" onclick={logOut}>Log out</button>
		{:else}
			<a href="/login">Log in</a>
			<a href="/register">Register</a>
		{/if}
	</nav>
</header>

<main>
	{@render children()}
</main>

<style>
	header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
		max-width: 900px;
		margin: 0 auto;
		padding: 1rem;
		border-bottom: 1px solid #ddd;
		font-family: system-ui, sans-serif;
	}

	.brand {
		font-weight: 700;
		color: inherit;
		text-decoration: none;
	}

	nav {
		display: flex;
		align-items: center;
		gap: 1rem;
	}

	.badge {
		margin-left: 0.25rem;
		padding: 0.1rem 0.4rem;
		border: 1px solid #555;
		border-radius: 4px;
		font-size: 0.8rem;
	}

	main {
		font-family: system-ui, sans-serif;
		max-width: 900px;
		margin: 2rem auto;
		padding: 0 1rem;
	}
</style>
