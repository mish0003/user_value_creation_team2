<script lang="ts">
	import { onMount } from 'svelte';
	import { api, GATEWAY_URL } from '#lib/api.js';

	type Shipment = {
		shipment_id: string;
		order_number: string;
		status: string;
		eta: string | null;
		updated_at: string;
	};

	let shipments = $state<Shipment[]>([]);
	let isLoading = $state(true);
	let errorMessage = $state('');

	function formatDate(iso: string | null): string {
		if (!iso) return '-';
		return new Date(iso).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' });
	}

	async function loadShipments() {
		try {
			const body = await api('/dhl/api/shipments');
			shipments = body.data.shipments;
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not load shipments';
		} finally {
			isLoading = false;
		}
	}

	onMount(loadShipments);
</script>

<svelte:head>
	<title>DHL - Shipments</title>
</svelte:head>

<main>
	<h1>DHL (LSP)</h1>
	<p>Current transport bookings and shipment statuses.</p>

	{#if isLoading}
		<p>Loading shipments...</p>
	{:else if errorMessage}
		<p class="error">Could not load shipments: {errorMessage}. Is the API gateway running on {GATEWAY_URL}?</p>
	{:else if shipments.length === 0}
		<p>No shipments yet.</p>
	{:else}
		<table>
			<thead>
				<tr>
					<th>Shipment ID</th>
					<th>Order number</th>
					<th>Status</th>
					<th>ETA</th>
					<th>Last update</th>
				</tr>
			</thead>
			<tbody>
				{#each shipments as shipment (shipment.shipment_id)}
					<tr>
						<td>{shipment.shipment_id}</td>
						<td>{shipment.order_number}</td>
						<td>{shipment.status}</td>
						<td>{formatDate(shipment.eta)}</td>
						<td>{formatDate(shipment.updated_at)}</td>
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
