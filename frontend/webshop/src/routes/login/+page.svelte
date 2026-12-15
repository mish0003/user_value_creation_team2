<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { login, redirectTarget } from '#lib/webshop/auth.js';
	import { session } from '#lib/webshop/session.svelte.js';

	// Why the customer was sent here: "expired" (the 7 days are over) or "login" (not logged in yet)
	const reason = $derived(page.url.searchParams.get('reason'));

	let email = $state('');
	let password = $state('');
	let errorMessage = $state('');
	let isSending = $state(false);

	// US-WS-02: log in with email address and password
	async function submit(event: SubmitEvent) {
		event.preventDefault();
		errorMessage = '';
		isSending = true;
		const outcome = await login(email, password);
		isSending = false;

		if (!outcome.ok) {
			// One general message: it never says whether the email address or the password was wrong
			errorMessage = outcome.message;
			password = '';
			return;
		}
		session.start(outcome.login);
		await goto(redirectTarget(page.url.searchParams.get('redirectTo')), { replaceState: true });
	}
</script>

<svelte:head>
	<title>GIFTS-4-U – log in</title>
</svelte:head>

<div class="mx-auto max-w-sm py-6">
	<div>
		<h1 class="text-3xl">Log in</h1>
		<p class="hint mt-2">Log in to add photos and place your order.</p>

		{#if reason === 'expired'}
			<p class="notice-warning mt-6" role="status">Your session has ended. Please log in again.</p>
		{:else if reason === 'login'}
			<p class="notice-info mt-6" role="status">Please log in to continue.</p>
		{/if}

		<form class="mt-6 grid gap-4" onsubmit={submit} novalidate>
			<label class="field">
				Email address
				<input class="input" type="email" name="email" autocomplete="email" bind:value={email} required />
			</label>
			<label class="field">
				Password
				<input class="input" type="password" name="password" autocomplete="current-password" bind:value={password} required />
			</label>

			{#if errorMessage}
				<p class="notice-error" role="alert">{errorMessage}</p>
			{/if}

			<button type="submit" class="btn-primary mt-2 py-3" disabled={isSending || !email || !password}>
				{isSending ? 'Logging in…' : 'Log in'}
			</button>
		</form>
	</div>

	<p class="mt-6 text-center text-sm text-ink-soft">No account yet? <a href="/register" class="font-semibold">Register</a></p>
</div>
