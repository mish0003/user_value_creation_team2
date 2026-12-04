<script lang="ts">
	import { onMount } from 'svelte';
	import { api, GATEWAY_URL } from '#lib/api.js';

	type Address = {
		recipient_name: string;
		street: string;
		house_number: string;
		postal_code: string;
		city: string;
		country: string;
	};

	type ShipmentLog = {
		event_type: string;
		reason: string | null;
		next_attempt_date: string | null;
		resolved: boolean;
		created_at: string;
	};

	type Shipment = {
		shipment_id: string;
		order_number: string;
		status: string;
		eta: string | null;
		updated_at: string;
	};

	type ShipmentDetail = Shipment & {
		leg: string;
		product_type: string;
		size: string;
		weight_kg: number;
		pickup_address: Address;
		delivery_address: Address;
		delivered_at: string | null;
		capacity_date: string | null;
		logs: ShipmentLog[];
	};

	type ActiveShortage = {
		capacity_date: string;
		reason: string;
		affected_shipments: { shipment_id: string; order_number: string; status: string }[];
	};

	let shipments = $state<Shipment[]>([]);
	let shortages = $state<ActiveShortage[]>([]);
	let reportingShortage = $state(false);
	let selectedShipment = $state<ShipmentDetail | null>(null);
	let loadingDetail = $state(false);
	let isLoading = $state(true);
	let errorMessage = $state('');
	let feedback = $state('');
	let warning = $state('');
	let busyId = $state('');
	let issueTypes = $state<Record<string, string>>({});
	let nextAttemptDates = $state<Record<string, string>>({});
	let rowShortageDates = $state<Record<string, string>>({});
	let pendingTime = $state<{
		shipmentId: string;
		status: 'picked_up' | 'in_transit' | 'delivered';
		value: string;
	} | null>(null);
	let editEtaValue = $state('');

	function defaultTomorrowDate(): string {
		const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
		return tomorrow.toISOString().slice(0, 10);
	}

	function toLocalDateTimeInput(iso: string | null): string {
		if (!iso) return '';
		const d = new Date(iso);
		const pad = (n: number) => String(n).padStart(2, '0');
		return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
	}

	function openNativePicker(
		button: HTMLButtonElement,
		shipmentId: string,
		status: 'picked_up' | 'in_transit' | 'delivered',
	) {
		const input = button.previousElementSibling as HTMLInputElement | null;
		if (!input) return;
		const initial =
			pendingTime?.shipmentId === shipmentId && pendingTime?.status === status
				? pendingTime.value
				: toLocalDateTimeInput(new Date().toISOString());
		input.value = initial;
		pendingTime = { shipmentId, status, value: initial };
		if (typeof input.showPicker === 'function') {
			input.showPicker();
		} else {
			input.click();
		}
	}

	function formatDate(iso: string | null): string {
		if (!iso) return '-';
		return new Date(iso).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' });
	}

	function formatAddress(addr: Address): string {
		return `${addr.recipient_name}, ${addr.street} ${addr.house_number}, ${addr.postal_code} ${addr.city} (${addr.country})`;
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

	async function openDetail(shipmentId: string) {
		loadingDetail = true;
		errorMessage = '';
		try {
			const body = await api(`/dhl/api/shipments/${shipmentId}`);
			selectedShipment = body.data.shipment;
			editEtaValue = toLocalDateTimeInput(body.data.shipment.eta);
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not load shipment details';
		} finally {
			loadingDetail = false;
		}
	}

	async function saveEta(shipmentId: string) {
		if (!editEtaValue) return;
		busyId = shipmentId;
		feedback = '';
		warning = '';
		errorMessage = '';

		try {
			const body = await api(`/dhl/api/shipments/${shipmentId}/eta`, {
				method: 'PATCH',
				body: JSON.stringify({ eta: new Date(editEtaValue).toISOString() }),
			});

			const updated: Shipment = body.data.shipment;
			shipments = shipments.map((s) => (s.shipment_id === shipmentId ? updated : s));
			if (selectedShipment?.shipment_id === shipmentId) {
				await openDetail(shipmentId);
			}

			if (body.data.warning) {
				warning = body.data.warning;
			} else {
				feedback = `ETA for ${shipmentId} updated and sent to control tower.`;
			}
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not update ETA';
		} finally {
			busyId = '';
		}
	}

	async function setStatus(shipmentId: string, status: string, customIso?: string) {
		busyId = shipmentId;
		feedback = '';
		warning = '';
		errorMessage = '';

		try {
			const payload: Record<string, string> = { status };
			const chosenTime = customIso || new Date().toISOString();

			if (status === 'in_transit') {
				payload.eta = chosenTime;
				payload.timestamp = chosenTime;
			} else if (status === 'picked_up' || status === 'delivered') {
				payload.timestamp = chosenTime;
			} else if (status === 'failed_delivery') {
				const selected = issueTypes[shipmentId] || 'customer_not_home';
				payload.reason = selected === 'incorrect_address' ? 'incorrect_address' : 'customer_not_home';
				payload.next_attempt_date = nextAttemptDates[shipmentId] || defaultTomorrowDate();
			}

			const body = await api(`/dhl/api/shipments/${shipmentId}/status`, {
				method: 'POST',
				body: JSON.stringify(payload),
			});

			pendingTime = null;
			const updated: Shipment = body.data.shipment;
			shipments = shipments.map((s) => (s.shipment_id === shipmentId ? updated : s));
			if (selectedShipment?.shipment_id === shipmentId) {
				await openDetail(shipmentId);
			}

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

	async function loadShortages() {
		try {
			const body = await api('/dhl/api/capacity/shortages');
			shortages = body.data.shortages;
		} catch {
			// Keep the page usable even if shortages could not be loaded
		}
	}

	async function reportShortage(targetDate: string) {
		if (!targetDate) return;
		reportingShortage = true;
		feedback = '';
		warning = '';
		errorMessage = '';

		try {
			const body = await api('/dhl/api/capacity/shortage', {
				method: 'POST',
				body: JSON.stringify({
					capacity_date: targetDate,
					reason: 'Vans available, no drivers',
				}),
			});

			await loadShortages();
			if (selectedShipment) {
				await openDetail(selectedShipment.shipment_id);
			}

			if (body.data.warning) {
				warning = body.data.warning;
			} else {
				feedback = `Capacity shortage reported for ${targetDate} (${body.data.affected_shipments.length} shipment(s) affected).`;
			}
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not report capacity shortage';
		} finally {
			reportingShortage = false;
		}
	}

	async function submitIssue(shipmentId: string) {
		const issue = issueTypes[shipmentId] || 'customer_not_home';
		if (issue === 'unknown') {
			await setStatus(shipmentId, 'unknown');
		} else if (issue === 'capacity_shortage') {
			await reportShortage(rowShortageDates[shipmentId] || '2026-11-28');
		} else {
			await setStatus(shipmentId, 'failed_delivery');
		}
	}

	async function endShortage(date: string) {
		reportingShortage = true;
		feedback = '';
		warning = '';
		errorMessage = '';

		try {
			const body = await api('/dhl/api/capacity/shortage/end', {
				method: 'POST',
				body: JSON.stringify({ capacity_date: date }),
			});

			await loadShortages();
			if (selectedShipment) {
				await openDetail(selectedShipment.shipment_id);
			}

			if (body.data.warning) {
				warning = body.data.warning;
			} else {
				feedback = `Capacity shortage ended for ${date}.`;
			}
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not end capacity shortage';
		} finally {
			reportingShortage = false;
		}
	}

	onMount(() => {
		loadShipments();
		loadShortages();
	});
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
					{@const selectedIssue = issueTypes[shipment.shipment_id] || 'customer_not_home'}
					<tr>
						<td>
							<button class="link-btn" onclick={() => openDetail(shipment.shipment_id)}>
								{shipment.shipment_id}
							</button>
						</td>
						<td>{shipment.order_number}</td>
						<td>{shipment.status}</td>
						<td>{formatDate(shipment.eta)}</td>
						<td>{formatDate(shipment.updated_at)}</td>
						<td class="actions">
							<div class="status-buttons">
								<span class="split-btn">
									<button
										disabled={busyId === shipment.shipment_id}
										onclick={() => setStatus(shipment.shipment_id, 'picked_up')}
									>
										Picked up
									</button>
									<input
										type="datetime-local"
										class="hidden-picker"
										tabindex="-1"
										aria-hidden="true"
										oninput={(e) => {
											if (e.currentTarget.value) {
												pendingTime = {
													shipmentId: shipment.shipment_id,
													status: 'picked_up',
													value: e.currentTarget.value,
												};
											}
										}}
									/>
									<button
										class="arrow-btn"
										title="Pick a custom date/time for Picked up"
										disabled={busyId === shipment.shipment_id}
										onclick={(e) => openNativePicker(e.currentTarget, shipment.shipment_id, 'picked_up')}
									>
										▾
									</button>
								</span>

								<span class="split-btn">
									<button
										disabled={busyId === shipment.shipment_id}
										onclick={() => setStatus(shipment.shipment_id, 'in_transit')}
									>
										In transit
									</button>
									<input
										type="datetime-local"
										class="hidden-picker"
										tabindex="-1"
										aria-hidden="true"
										oninput={(e) => {
											if (e.currentTarget.value) {
												pendingTime = {
													shipmentId: shipment.shipment_id,
													status: 'in_transit',
													value: e.currentTarget.value,
												};
											}
										}}
									/>
									<button
										class="arrow-btn"
										title="Pick a custom ETA date/time for In transit"
										disabled={busyId === shipment.shipment_id}
										onclick={(e) => openNativePicker(e.currentTarget, shipment.shipment_id, 'in_transit')}
									>
										▾
									</button>
								</span>

								<span class="split-btn">
									<button
										disabled={busyId === shipment.shipment_id}
										onclick={() => setStatus(shipment.shipment_id, 'delivered')}
									>
										Delivered
									</button>
									<input
										type="datetime-local"
										class="hidden-picker"
										tabindex="-1"
										aria-hidden="true"
										oninput={(e) => {
											if (e.currentTarget.value) {
												pendingTime = {
													shipmentId: shipment.shipment_id,
													status: 'delivered',
													value: e.currentTarget.value,
												};
											}
										}}
									/>
									<button
										class="arrow-btn"
										title="Pick a custom date/time for Delivered"
										disabled={busyId === shipment.shipment_id}
										onclick={(e) => openNativePicker(e.currentTarget, shipment.shipment_id, 'delivered')}
									>
										▾
									</button>
								</span>

								{#if pendingTime?.shipmentId === shipment.shipment_id}
									<span class="pending-confirm">
										<span>{pendingTime.status.replace('_', ' ')}: {pendingTime.value.replace('T', ' ')}</span>
										<button
											disabled={busyId === shipment.shipment_id}
											onclick={() =>
												pendingTime &&
												setStatus(
													shipment.shipment_id,
													pendingTime.status,
													new Date(pendingTime.value).toISOString(),
												)}
										>
											Confirm
										</button>
										<button onclick={() => (pendingTime = null)} title="Cancel">✕</button>
									</span>
								{/if}
							</div>

							<div class="fail-box">
								<select
									aria-label="Issue type"
									value={selectedIssue}
									onchange={(e) => (issueTypes[shipment.shipment_id] = e.currentTarget.value)}
								>
									<option value="customer_not_home">Failed delivery: Not home</option>
									<option value="incorrect_address">Failed delivery: Wrong address</option>
									<option value="unknown">Unknown status (package lost)</option>
									<option value="capacity_shortage">Capacity shortage</option>
								</select>

								{#if selectedIssue === 'customer_not_home' || selectedIssue === 'incorrect_address'}
									<label class="fail-date-label">
										New date:
										<input
											type="date"
											aria-label="New date for next delivery attempt"
											value={nextAttemptDates[shipment.shipment_id] || defaultTomorrowDate()}
											onchange={(e) => (nextAttemptDates[shipment.shipment_id] = e.currentTarget.value)}
										/>
									</label>
								{:else if selectedIssue === 'capacity_shortage'}
									<label class="fail-date-label">
										Date:
										<input
											type="date"
											aria-label="Capacity shortage date"
											value={rowShortageDates[shipment.shipment_id] || '2026-11-28'}
											onchange={(e) => (rowShortageDates[shipment.shipment_id] = e.currentTarget.value)}
										/>
									</label>
								{/if}

								<button
									class="fail-submit"
									disabled={busyId === shipment.shipment_id || reportingShortage}
									onclick={() => submitIssue(shipment.shipment_id)}
								>
									Confirm
								</button>
							</div>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}

	{#if loadingDetail}
		<p>Loading shipment details...</p>
	{:else if selectedShipment}
		<section class="detail-card">
			<div class="detail-header">
				<h2>Shipment {selectedShipment.shipment_id}</h2>
				<button onclick={() => (selectedShipment = null)}>Close</button>
			</div>

			<div class="detail-grid">
				<div>
					<p><strong>Order:</strong> {selectedShipment.order_number}</p>
					<p><strong>Status:</strong> {selectedShipment.status}</p>
					<p><strong>Route (leg):</strong> {selectedShipment.leg}</p>
					<p><strong>Product:</strong> {selectedShipment.product_type} ({selectedShipment.size}), {selectedShipment.weight_kg} kg</p>
				</div>
				<div>
					<p><strong>Pickup:</strong> {formatAddress(selectedShipment.pickup_address)}</p>
					<p><strong>Delivery:</strong> {formatAddress(selectedShipment.delivery_address)}</p>
					<p><strong>ETA:</strong> {formatDate(selectedShipment.eta)}</p>
					<p class="eta-edit">
						<input
							type="datetime-local"
							aria-label="Update ETA"
							bind:value={editEtaValue}
						/>
						<button
							disabled={busyId === selectedShipment.shipment_id || !editEtaValue}
							onclick={() => selectedShipment && saveEta(selectedShipment.shipment_id)}
						>
							Update ETA
						</button>
					</p>
					<p><strong>Delivered at:</strong> {formatDate(selectedShipment.delivered_at)}</p>
				</div>
			</div>

			<h3>Event history</h3>
			{#if selectedShipment.logs.length === 0}
				<p>No events logged yet.</p>
			{:else}
				<ul class="log-list">
					{#each selectedShipment.logs as log}
						<li>
							<strong>{log.event_type}</strong> — {formatDate(log.created_at)}
							{#if log.reason} ({log.reason}){/if}
							{#if log.next_attempt_date} — next attempt: {log.next_attempt_date}{/if}
							{#if !log.resolved} <span class="open-tag">open</span>{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	{/if}

	{#if shortages.length > 0}
		<section class="shortage-card">
			<h2>Active capacity shortages</h2>
			<ul class="shortage-list">
				{#each shortages as shortage}
					<li>
						<strong>{shortage.capacity_date}</strong> — {shortage.reason}
						(affected:
						{shortage.affected_shipments.map((s) => `${s.shipment_id} / ${s.order_number}`).join(', ')})
						<button
							disabled={reportingShortage}
							onclick={() => endShortage(shortage.capacity_date)}
						>
							End shortage
						</button>
					</li>
				{/each}
			</ul>
		</section>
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
		flex-direction: column;
		gap: 0.4rem;
		align-items: flex-start;
	}

	.status-buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		align-items: center;
	}

	.split-btn {
		display: inline-flex;
		position: relative;
	}

	.hidden-picker {
		position: absolute;
		opacity: 0;
		width: 0;
		height: 0;
		padding: 0;
		border: 0;
		pointer-events: none;
	}

	.split-btn button:first-child {
		border-top-right-radius: 0;
		border-bottom-right-radius: 0;
	}

	.arrow-btn {
		border-left: none;
		padding: 0.25rem 0.4rem;
		border-top-left-radius: 0;
		border-bottom-left-radius: 0;
		cursor: pointer;
	}

	.pending-confirm {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.2rem 0.45rem;
		background: #eef4ff;
		border: 1px solid #b6c8f5;
		border-radius: 4px;
		font-size: 0.8rem;
	}

	.fail-box {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		align-items: center;
		background: #f5b7b1;
		color: #3b0a0a;
		border: 1px solid #d98880;
		padding: 0.35rem 0.55rem;
		border-radius: 5px;
		font-size: 0.85rem;
	}

	.fail-date-label {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		color: #3b0a0a;
	}

	button.fail-submit {
		background: #e0e0e0;
		color: #111;
		border: 1px solid #888;
		border-radius: 3px;
		cursor: pointer;
	}

	button.fail-submit:hover {
		background: #d0d0d0;
	}

	button,
	select,
	input {
		padding: 0.25rem 0.5rem;
		font-size: 0.85rem;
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

	.link-btn {
		background: none;
		border: none;
		color: #0b57d0;
		text-decoration: underline;
		cursor: pointer;
		padding: 0;
		font-size: inherit;
	}

	.detail-card {
		margin-top: 1.5rem;
		padding: 1rem 1.25rem;
		border: 1px solid #ccc;
		border-radius: 6px;
		background: #fafafa;
	}

	.detail-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin-bottom: 0.75rem;
	}

	.detail-header h2 {
		margin: 0;
	}

	.detail-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
		gap: 0.5rem 1.5rem;
	}

	.detail-grid p {
		margin: 0.25rem 0;
	}

	.eta-edit {
		display: flex;
		gap: 0.35rem;
		align-items: center;
	}

	.log-list {
		padding-left: 1.25rem;
		margin: 0.5rem 0 0;
	}

	.open-tag {
		background: #b00020;
		color: white;
		font-size: 0.75rem;
		padding: 0.1rem 0.4rem;
		border-radius: 3px;
		margin-left: 0.25rem;
	}

	.shortage-card {
		margin-top: 2rem;
		padding: 1rem 1.25rem;
		border: 1px solid #ccc;
		border-radius: 6px;
		background: #fff8f8;
	}

	.shortage-card h2 {
		margin-top: 0;
	}

	.shortage-list {
		padding-left: 1.25rem;
		margin: 0.5rem 0 0;
	}
</style>
