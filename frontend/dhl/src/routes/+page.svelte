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
	let feedback = $state('');
	let warning = $state('');
	let busyId = $state('');
	let failedReasons = $state<Record<string, string>>({});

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

	async function setStatus(shipmentId: string, status: string) {
		busyId = shipmentId;
		feedback = '';
		warning = '';
		errorMessage = '';

		try {
			const payload: Record<string, string> = { status };
			if (status === 'failed_delivery') {
				payload.reason = failedReasons[shipmentId] || 'customer_not_home';
			}

			const body = await api(`/dhl/api/shipments/${shipmentId}/status`, {
				method: 'POST',
				body: JSON.stringify(payload),
			});

			const updated: Shipment = body.data.shipment;
			shipments = shipments.map((s) => (s.shipment_id === shipmentId ? updated : s));

			if (body.data.warning) {
				warning = body.data.warning;
			} else {
				feedback = `${shipmentId} updated to ${updated.status} and sent to control tower.`;
			}
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not update shipment';
		} finally {
			busyId = '';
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

	{#if feedback}
		<p class="success">{feedback}</p>
	{/if}
	{#if warning}
		<p class="warning">{warning}</p>
	{/if}
	{#if errorMessage}
		<p class="error">Error: {errorMessage} (gateway: {GATEWAY_URL})</p>
	{/if}

	{#if isLoading}
		<p>Loading shipments...</p>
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
					<th>Actions</th>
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
						<td class="actions">
							<button
								disabled={busyId === shipment.shipment_id}
								onclick={() => setStatus(shipment.shipment_id, 'picked_up')}
							>
								Picked up
							</button>
							<button
								disabled={busyId === shipment.shipment_id}
								onclick={() => setStatus(shipment.shipment_id, 'in_transit')}
							>
								In transit
							</button>
							<button
								disabled={busyId === shipment.shipment_id}
								onclick={() => setStatus(shipment.shipment_id, 'delivered')}
							>
								Delivered
							</button>
							<span class="fail-group">
								<select
									value={failedReasons[shipment.shipment_id] || 'customer_not_home'}
									onchange={(e) => (failedReasons[shipment.shipment_id] = e.currentTarget.value)}
								>
									<option value="customer_not_home">Not home</option>
									<option value="incorrect_address">Wrong address</option>
								</select>
								<button
									class="danger"
									disabled={busyId === shipment.shipment_id}
									onclick={() => setStatus(shipment.shipment_id, 'failed_delivery')}
								>
									Failed delivery
								</button>
							</span>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}
</main>

<style>
	main {
		font-family: system-ui, sans-serif;
		max-width: 1100px;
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

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		align-items: center;
	}

	.fail-group {
		display: inline-flex;
		gap: 0.25rem;
	}

	button,
	select {
		padding: 0.25rem 0.5rem;
		font-size: 0.85rem;
	}

	button.danger {
		background: #b00020;
		color: white;
		border: none;
		border-radius: 3px;
		cursor: pointer;
	}

	.success {
		color: #1b5e20;
	}

	.warning {
		color: #9a5b00;
	}

	.error {
		color: #b00020;
	}
</style>
