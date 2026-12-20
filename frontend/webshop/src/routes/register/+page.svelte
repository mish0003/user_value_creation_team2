<script lang="ts">
	import { goto } from '$app/navigation';
	import { checkRegisterForm, register, MIN_PASSWORD_LENGTH, type RegisterForm } from '#lib/webshop/auth.js';
	import { CHECK_DETAILS } from '#lib/webshop/messages.js';
	import { session } from '#lib/webshop/session.svelte.js';

	// US-WS-01: a personal account orders as B2C, a business account as B2B
	const form = $state<RegisterForm>({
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
			// A wrong field says what is wrong next to the field itself
			errorMessage = Object.keys(outcome.fields).length > 0 ? CHECK_DETAILS : outcome.message;
			return;
		}
		// Registering also logs in, so the customer can order straight away
		session.start(outcome.login);
		await goto('/', { replaceState: true });
	}
</script>

<svelte:head>
	<title>Create an account | GIFTS-4-U</title>
</svelte:head>

<div class="mx-auto max-w-xl">
	<h1>Create an account</h1>

	<form class="card mt-6 grid gap-8 p-6 sm:p-8" onsubmit={handleSubmit} novalidate>
		<fieldset>
			<legend class="mb-3 font-semibold">Account type</legend>
			<div class="grid gap-3 sm:grid-cols-2">
				{#each [{ value: 'personal', title: 'Personal', text: 'I order for myself' }, { value: 'business', title: 'Business', text: 'I order for my company' }] as option (option.value)}
					<label
						class="grid cursor-pointer grid-cols-[auto_1fr] items-start gap-3 rounded-md border border-ink/20 p-4 hover:border-ink/40 has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand"
					>
						<input type="radio" name="account_type" value={option.value} bind:group={form.account_type} class="mt-1 size-4 accent-brand" />
						<span>
							<span class="block font-semibold">{option.title}</span>
							<span class="hint">{option.text}</span>
						</span>
					</label>
				{/each}
			</div>
		</fieldset>

		<fieldset class="grid gap-4 sm:grid-cols-2">
			<legend class="mb-3 font-semibold">Your details</legend>
			{#if form.account_type === 'business'}
				<label class="field sm:col-span-2">
					Company name
					<input class="input" autocomplete="organization" bind:value={form.company_name} aria-invalid={!!fieldErrors.company_name} required />
					{#if fieldErrors.company_name}<span class="field-error">{fieldErrors.company_name}</span>{/if}
				</label>
			{/if}
			<label class="field">
				First name
				<input class="input" autocomplete="given-name" bind:value={form.first_name} aria-invalid={!!fieldErrors.first_name} required />
				{#if fieldErrors.first_name}<span class="field-error">{fieldErrors.first_name}</span>{/if}
			</label>
			<label class="field">
				Last name
				<input class="input" autocomplete="family-name" bind:value={form.last_name} aria-invalid={!!fieldErrors.last_name} required />
				{#if fieldErrors.last_name}<span class="field-error">{fieldErrors.last_name}</span>{/if}
			</label>
			<label class="field sm:col-span-2">
				Email address
				<input class="input" type="email" autocomplete="email" bind:value={form.email} aria-invalid={!!fieldErrors.email} required />
				{#if fieldErrors.email}<span class="field-error">{fieldErrors.email}</span>{/if}
			</label>
			<label class="field sm:col-span-2">
				Password
				<input
					class="input"
					type="password"
					autocomplete="new-password"
					minlength={MIN_PASSWORD_LENGTH}
					bind:value={form.password}
					aria-invalid={!!fieldErrors.password}
					required
				/>
				<span class="hint">At least {MIN_PASSWORD_LENGTH} characters.</span>
				{#if fieldErrors.password}<span class="field-error">{fieldErrors.password}</span>{/if}
			</label>
		</fieldset>

		<fieldset class="grid gap-4 border-t border-line pt-6 sm:grid-cols-6">
			<legend class="sr-only">Address (optional)</legend>
			<div class="sm:col-span-6">
				<p class="font-semibold">Address <span class="font-normal text-ink-soft">(optional)</span></p>
				<p class="hint mt-1">We fill this in for you when you place an order. You can change it per order.</p>
			</div>
			<label class="field sm:col-span-4">
				Street
				<input class="input" autocomplete="address-line1" bind:value={form.street} />
			</label>
			<label class="field sm:col-span-2">
				House number
				<input class="input" bind:value={form.house_number} />
			</label>
			<label class="field sm:col-span-2">
				Postal code
				<input class="input" autocomplete="postal-code" bind:value={form.postal_code} />
			</label>
			<label class="field sm:col-span-3">
				City
				<input class="input" autocomplete="address-level2" bind:value={form.city} />
			</label>
			<label class="field sm:col-span-1">
				Country
				<input class="input uppercase" autocomplete="country" maxlength="2" bind:value={form.country} aria-invalid={!!fieldErrors.country} />
			</label>
			<span class="hint -mt-2 sm:col-span-6">Country as 2 letters, for example NL.</span>
			{#if fieldErrors.country}<span class="field-error sm:col-span-6">{fieldErrors.country}</span>{/if}
		</fieldset>

		{#if errorMessage}
			<p class="notice-error" role="alert">{errorMessage}</p>
		{/if}

		<div class="flex flex-wrap items-center gap-4">
			<button type="submit" class="btn-primary px-8 py-3" disabled={isSending}>
				{isSending ? 'Creating account…' : 'Create account'}
			</button>
			<p class="text-sm text-ink-soft">Already have an account? <a href="/login" class="font-semibold">Log in</a></p>
		</div>
	</form>
</div>
