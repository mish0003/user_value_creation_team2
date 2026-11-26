<script lang="ts">
	import { onMount } from 'svelte';
	import { PRINTING_API_URL } from '$app/env/public';

	// One print job as the printing API returns it (contracts.md, section 5.2)
	type PrintJob = {
		print_job_id: number;
		order_number: string;
		line_number: number;
		status: string;
		updated_at: string;
	};

	// The API address comes from the environment variable PRINTING_API_URL (see src/env.ts)
	const apiUrl = PRINTING_API_URL;

	let printJobs = $state<PrintJob[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

	// Shows a timestamp like 26-11-2026 09:15 instead of the long ISO text
	function formatDate(isoText: string): string {
		return new Date(isoText).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' });
	}

	async function loadPrintJobs() {
		try {
			const response = await fetch(`${apiUrl}/print-jobs`);
			if (!response.ok) {
				throw new Error(`The printing API answered with status ${response.status}`);
			}
			const body = await response.json();
			printJobs = body.data.print_jobs;
		} catch (error) {
			// Show a clear message instead of an empty page when the API is not running
			errorMessage = error instanceof Error ? error.message : 'Could not load the print jobs';
		} finally {
			isLoading = false;
		}
	}

	// Load the list when the page opens in the browser
	onMount(loadPrintJobs);
</script>

<svelte:head>
	<title>Printing – print jobs</title>
</svelte:head>

<main>
	<h1>Printing (PRINTZ)</h1>
	<p>All print jobs that the printing service has received.</p>

	{#if isLoading}
		<p>Loading print jobs…</p>
	{:else if errorMessage}
		<p class="error">Could not load the print jobs: {errorMessage}. Is the printing API running on {apiUrl}?</p>
	{:else if printJobs.length === 0}
		<p>There are no print jobs yet.</p>
	{:else}
		<table>
			<thead>
				<tr>
					<th>Print job</th>
					<th>Order number</th>
					<th>Line</th>
					<th>Status</th>
					<th>Last update</th>
				</tr>
			</thead>
			<tbody>
				{#each printJobs as printJob (printJob.print_job_id)}
					<tr>
						<td>{printJob.print_job_id}</td>
						<td>{printJob.order_number}</td>
						<td>{printJob.line_number}</td>
						<td>{printJob.status}</td>
						<td>{formatDate(printJob.updated_at)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}
</main>

<style>
	main {
		font-family: system-ui, sans-serif;
		max-width: 900px;
		margin: 2rem auto;
		padding: 0 1rem;
	}

	table {
		width: 100%;
		border-collapse: collapse;
	}

	th,
	td {
		text-align: left;
		padding: 0.5rem;
		border-bottom: 1px solid #ddd;
	}

	.error {
		color: #b00020;
	}
</style>
