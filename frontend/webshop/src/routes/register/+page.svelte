<script lang="ts">
	import { goto } from '$app/navigation';
	import { checkRegisterForm, register, MIN_PASSWORD_LENGTH, type RegisterForm } from '#lib/webshop/auth.js';
	import { session } from '#lib/webshop/session.svelte.js';

	// US-WS-01: a personal account orders as B2C, a business account as B2B
	let form = $state<RegisterForm>({
		first_name: '',
		last_name: '',
		email: '',
		password: '',
		account_type: 'personal',
		company_name: '',
		street: '',
		house_number: '',
		postal_code: '',
		city: '',
		country: 'NL'
	});
	let fieldErrors = $state<Record<string, string>>({});
	let errorMessage = $state('');
	let isSending = $state(false);

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		errorMessage = '';
		fieldErrors = checkRegisterForm(form);
		if (Object.keys(fieldErrors).length > 0) return;

		isSending = true;
		const outcome = await register(form);
		isSending = false;

		if (!outcome.ok) {
			fieldErrors = outcome.fields;
			errorMessage = outcome.message;
			return;
		}
		// Registering also logs in, so the customer can order straight away
		session.start(outcome.login);
		await goto('/', { replaceState: true });
	}
</script>

<svelte:head>
	<title>Web shop – register</title>
</svelte:head>

<h1>Register</h1>

<form onsubmit={handleSubmit} novalidate>
	<fieldset>
		<legend>Account type</legend>
		<label class="choice">
			<input type="radio" name="account_type" value="personal" bind:group={form.account_type} />
			Personal – I order for myself (B2C)
		</label>
		<label class="choice">
			<input type="radio" name="account_type" value="business" bind:group={form.account_type} />
			Business – I order on behalf of my company (B2B)
		</label>
	</fieldset>

	{#if form.account_type === 'business'}
		<label>
			Company name
			<input autocomplete="organization" bind:value={form.company_name} aria-invalid={!!fieldErrors.company_name} required />
			{#if fieldErrors.company_name}<span class="error">{fieldErrors.company_name}</span>{/if}
		</label>
	{/if}

	<label>
		First name
		<input autocomplete="given-name" bind:value={form.first_name} aria-invalid={!!fieldErrors.first_name} required />
		{#if fieldErrors.first_name}<span class="error">{fieldErrors.first_name}</span>{/if}
	</label>
	<label>
		Last name
		<input autocomplete="family-name" bind:value={form.last_name} aria-invalid={!!fieldErrors.last_name} required />
		{#if fieldErrors.last_name}<span class="error">{fieldErrors.last_name}</span>{/if}
	</label>
	<label>
		Email address
		<input type="email" autocomplete="email" bind:value={form.email} aria-invalid={!!fieldErrors.email} required />
		{#if fieldErrors.email}<span class="error">{fieldErrors.email}</span>{/if}
	</label>
	<label>
		Password
		<input
			type="password"
			autocomplete="new-password"
			minlength={MIN_PASSWORD_LENGTH}
			bind:value={form.password}
			aria-invalid={!!fieldErrors.password}
			required
		/>
		<span class="hint">At least {MIN_PASSWORD_LENGTH} characters.</span>
		{#if fieldErrors.password}<span class="error">{fieldErrors.password}</span>{/if}
	</label>

	<fieldset>
		<legend>Address (optional)</legend>
		<p class="hint">We fill this in for you when you place an order. You can change it per order.</p>
		<label>
			Street
			<input autocomplete="address-line1" bind:value={form.street} />
		</label>
		<label>
			House number
			<input bind:value={form.house_number} />
		</label>
		<label>
			Postal code
			<input autocomplete="postal-code" bind:value={form.postal_code} />
		</label>
		<label>
			City
			<input autocomplete="address-level2" bind:value={form.city} />
		</label>
		<label>
			Country (2 letters)
			<input autocomplete="country" maxlength="2" bind:value={form.country} aria-invalid={!!fieldErrors.country} />
			{#if fieldErrors.country}<span class="error">{fieldErrors.country}</span>{/if}
		</label>
	</fieldset>

	{#if errorMessage}
		<p class="error" role="alert">{errorMessage}</p>
	{/if}

	<button type="submit" disabled={isSending}>
		{isSending ? 'Creating account…' : 'Create account'}
	</button>
</form>

<p>Already have an account? <a href="/login">Log in</a></p>

<style>
	form {
		display: grid;
		gap: 0.75rem;
		max-width: 420px;
	}

	label {
		display: grid;
		gap: 0.25rem;
	}

	.choice {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	fieldset {
		display: grid;
		gap: 0.5rem;
		border: 1px solid #ddd;
		padding: 0.75rem;
	}

	button {
		justify-self: start;
		padding: 0.5rem 1rem;
	}

	.hint {
		color: #555;
		font-size: 0.9rem;
	}

	.error {
		margin: 0;
		color: #b00020;
		font-size: 0.9rem;
	}
</style>
