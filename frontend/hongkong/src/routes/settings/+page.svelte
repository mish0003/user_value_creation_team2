<script lang="ts">
	import { onMount } from 'svelte';
	import {
		loadLeadTime,
		saveLeadTime,
		describeLeadTime,
		plannedDispatchFor,
		MIN_LEAD_TIME_DAYS,
		MAX_LEAD_TIME_DAYS,
		type LeadTimeSetting,
		type SaveOutcome
	} from '#lib/hongkong/settings.js';

	let setting = $state<LeadTimeSetting | null>(null);
	let loadError = $state('');
	// What the supplier types; a number input gives a number, or null when it is empty
	let leadTimeDays = $state<number | null>(null);
	let outcome = $state<SaveOutcome | null>(null);
	let isSaving = $state(false);

	// Example on the page: what a purchase order arriving today would get
	const today = new Date();

	onMount(async () => {
		const result = await loadLeadTime();
		if (result.kind === 'found') {
			setting = result.setting;
			leadTimeDays = result.setting.lead_time_days;
		} else {
			loadError = result.message;
		}
	});

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (leadTimeDays === null) return;
		isSaving = true;
		outcome = await saveLeadTime(leadTimeDays);
		if (outcome.kind === 'success') setting = outcome.setting;
		isSaving = false;
	}
</script>

<svelte:head>
	<title>Lead time – Hong Kong supplier</title>
</svelte:head>

<div class="page">
	<p><a href="/">← All purchase orders</a></p>
	<h1>Replenishment lead time</h1>
	<p>
		The planned dispatch date of a new purchase order is the day it arrives plus this lead time, and a dispatch gets an
		expected arrival date at the warehouse of the dispatch date plus this lead time. A change applies to purchase orders
		that arrive after it and to every dispatch after it, also of purchase orders that are already waiting to be
		dispatched. Planned dispatch dates and arrival dates that were already sent to the warehouse stay the same.
	</p>

	{#if loadError}
		<p class="outcome error" role="alert">Could not load the lead time: {loadError}</p>
	{:else if setting}
		<p>
			Current lead time: <strong>{describeLeadTime(setting.lead_time_days)}</strong>
			{#if setting.updated_at}
				(changed {setting.updated_at.slice(0, 10)})
			{:else}
				(the default of {describeLeadTime(setting.default_lead_time_days)})
			{/if}
		</p>

		<form onsubmit={save}>
			<label>
				Lead time in days
				<input type="number" bind:value={leadTimeDays} required min={MIN_LEAD_TIME_DAYS} max={MAX_LEAD_TIME_DAYS} step="1" />
			</label>
			<button type="submit" disabled={isSaving}>{isSaving ? 'Saving…' : 'Save'}</button>
		</form>
		{#if leadTimeDays !== null && Number.isInteger(leadTimeDays) && leadTimeDays >= MIN_LEAD_TIME_DAYS && leadTimeDays <= MAX_LEAD_TIME_DAYS}
			<p class="hint">
				Example: a purchase order arriving today ({plannedDispatchFor(today, 0)}) gets planned dispatch
				{plannedDispatchFor(today, leadTimeDays)}.
			</p>
		{/if}

		{#if outcome}
			<p class="outcome {outcome.kind}" role="status">{outcome.message}</p>
		{/if}
	{:else}
		<p>Loading lead time…</p>
	{/if}
</div>

<style>
	.page {
		font-family: system-ui, sans-serif;
		max-width: 1100px;
		margin: 2rem auto;
		padding: 0 1rem;
	}

	form {
		display: flex;
		align-items: end;
		gap: 1rem;
	}

	label {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	input {
		width: 8rem;
	}

	.hint {
		color: #555;
	}

	/* Green saved, red not saved */
	.outcome {
		padding: 0.5rem 0.75rem;
		border-radius: 4px;
	}

	.outcome.success {
		background: #e6f4ea;
		color: #1e6b34;
	}

	.outcome.error {
		background: #fdecea;
		color: #b00020;
	}
</style>
