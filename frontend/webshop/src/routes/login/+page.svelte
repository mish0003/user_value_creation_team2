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
	<title>Web shop – log in</title>
</svelte:head>

<h1>Log in</h1>

{#if reason === 'expired'}
	<p class="notice" role="status">Your session has ended. Please log in again.</p>
{:else if reason === 'login'}
	<p class="notice" role="status">Please log in to continue.</p>
{/if}

<form onsubmit={submit} novalidate>
	<label>
		Email address
		<input type="email" name="email" autocomplete="email" bind:value={email} required />
	</label>
	<label>
		Password
		<input type="password" name="password" autocomplete="current-password" bind:value={password} required />
	</label>

	{#if errorMessage}
		<p class="error" role="alert">{errorMessage}</p>
	{/if}

	<button type="submit" disabled={isSending || !email || !password}>
		{isSending ? 'Logging in…' : 'Log in'}
	</button>
</form>

<p>No account yet? <a href="/register">Register</a></p>

<style>
	form {
		display: grid;
		gap: 0.75rem;
		max-width: 360px;
	}

	label {
		display: grid;
		gap: 0.25rem;
	}

	button {
		justify-self: start;
		padding: 0.5rem 1rem;
	}

	.notice {
		max-width: 360px;
		padding: 0.5rem 0.75rem;
		border-radius: 4px;
		background: #fff4e5;
	}

	.error {
		margin: 0;
		color: #b00020;
	}
</style>
