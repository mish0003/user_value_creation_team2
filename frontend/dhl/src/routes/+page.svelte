<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/api.js';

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
		leg: string;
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
	let selectedLeg = $state('all');
	let selectedStatus = $state('all');
	let shortages = $state<ActiveShortage[]>([]);
	let reportingShortage = $state(false);
	let shortageDate = $state(new Date().toISOString().slice(0, 10));
	let selectedShortageIds = $state<string[]>([]);
	let shortageDropdownOpen = $state(false);
	let endShortageEta = $state('');
	let selectedShipment = $state<ShipmentDetail | null>(null);
	let loadingDetailId = $state('');
	let isLoading = $state(true);
	let errorMessage = $state('');
	let loadError = $state('');
	let feedback = $state('');
	let warning = $state('');
	let busyId = $state('');
	let openProblemsId = $state('');
	let editEtaValue = $state('');
	let mutationVersion = 0;

	const LEG_FILTER_KEY = 'dhl-leg-filter';
	const STATUS_FILTER_KEY = 'dhl-status-filter';
	const REFRESH_INTERVAL_MS = 5000;

	const LEG_OPTIONS = [
		{ value: 'all', label: 'All legs' },
		{ value: 'hk_to_warehouse', label: 'HK -> Warehouse' },
		{ value: 'warehouse_to_printing', label: 'Warehouse -> Printing' },
		{ value: 'print_to_customer', label: 'Printing -> Customer' },
	];

	const STATUS_OPTIONS = [
		{ value: 'all', label: 'All statuses' },
		{ value: 'booked', label: 'Booked' },
		{ value: 'picked_up', label: 'Picked up' },
		{ value: 'in_transit', label: 'In transit' },
		{ value: 'delivered', label: 'Delivered' },
		{ value: 'failed_delivery', label: 'Failed delivery' },
		{ value: 'unknown', label: 'Unknown' },
	];

	function loadSavedFilter(key: string, validValues: string[]): string {
		try {
			const saved = localStorage.getItem(key);
			if (saved && validValues.includes(saved)) {
				return saved;
			}
		} catch {
			// Ignore storage errors if localStorage is blocked
		}
		return 'all';
	}

	function saveFilter(key: string, value: string) {
		try {
			localStorage.setItem(key, value);
		} catch {
			// Ignore storage errors if localStorage is blocked
		}
	}

	let openShipments = $derived(shipments.filter((s) => s.status !== 'delivered'));
	let visibleShipments = $derived(
		shipments.filter((s) => {
			const matchesLeg = selectedLeg === 'all' || s.leg === selectedLeg;
			const matchesStatus = selectedStatus === 'all' || s.status === selectedStatus;
			return matchesLeg && matchesStatus;
		}),
	);

	function toggleShortageShipment(shipmentId: string) {
		if (selectedShortageIds.includes(shipmentId)) {
			selectedShortageIds = selectedShortageIds.filter((id) => id !== shipmentId);
		} else {
			selectedShortageIds = [...selectedShortageIds, shipmentId];
		}
	}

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

	function openNativePicker(button: HTMLButtonElement) {
		const input = button.previousElementSibling as HTMLInputElement | null;
		if (!input) return;
		input.value = toLocalDateTimeInput(new Date().toISOString());
		if (typeof input.showPicker === 'function') {
			input.showPicker();
		} else {
			input.click();
		}
	}

	function openDatePicker(button: HTMLButtonElement, defaultDate: string) {
		const input = button.previousElementSibling as HTMLInputElement | null;
		if (!input) return;
		input.value = defaultDate;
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

	function formatLabel(value: string): string {
		const labels: Record<string, string> = {
			hk_to_warehouse: 'HK -> Warehouse',
			warehouse_to_printing: 'Warehouse -> Printing',
			print_to_customer: 'Printing -> Customer',
			eta_updated: 'ETA updated',
		};
		if (labels[value]) return labels[value];
		const spaced = value.replaceAll('_', ' ');
		return spaced.charAt(0).toUpperCase() + spaced.slice(1);
	}

	function formatAddress(addr: Address): string {
		return `${addr.recipient_name}, ${addr.street} ${addr.house_number}, ${addr.postal_code} ${addr.city} (${addr.country})`;
	}

	async function loadShipments(isBackground = false) {
		const version = mutationVersion;
		try {
			const body = await api('/dhl/api/shipments');
			if (isBackground && (busyId || reportingShortage || version !== mutationVersion)) {
				return;
			}
			shipments = body.data.shipments;
			loadError = '';
		} catch (error) {
			loadError = error instanceof Error ? error.message : 'Could not load shipments';
		} finally {
			isLoading = false;
		}
	}

	async function refreshSelectedShipment() {
		const openId = selectedShipment?.shipment_id;
		if (!openId) return;
		const version = mutationVersion;
		try {
			const body = await api(`/dhl/api/shipments/${openId}`);
			if (
				busyId ||
				reportingShortage ||
				version !== mutationVersion ||
				selectedShipment?.shipment_id !== openId
			) {
				return;
			}
			const updated: ShipmentDetail = body.data.shipment;
			const prevEtaInput = toLocalDateTimeInput(selectedShipment.eta);
			selectedShipment = updated;
			if (editEtaValue === prevEtaInput) {
				editEtaValue = toLocalDateTimeInput(updated.eta);
			}
		} catch {
			// Ignore background detail errors; loadShipments already handles connection errors
		}
	}

	async function openDetail(shipmentId: string, forceRefresh = false) {
		if (!forceRefresh && selectedShipment?.shipment_id === shipmentId) {
			selectedShipment = null;
			return;
		}
		loadingDetailId = shipmentId;
		errorMessage = '';
		try {
			const body = await api(`/dhl/api/shipments/${shipmentId}`);
			selectedShipment = body.data.shipment;
			editEtaValue = toLocalDateTimeInput(body.data.shipment.eta);
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not load shipment details';
		} finally {
			loadingDetailId = '';
		}
	}

	async function saveEta(shipmentId: string) {
		if (!editEtaValue) return;
		mutationVersion += 1;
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
				await openDetail(shipmentId, true);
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

	async function setStatus(
		shipmentId: string,
		status: string,
		options?: { customIso?: string; reason?: string; nextAttemptDate?: string },
	) {
		mutationVersion += 1;
		busyId = shipmentId;
		openProblemsId = '';
		feedback = '';
		warning = '';
		errorMessage = '';

		try {
			const payload: Record<string, string> = { status };
			const chosenTime = options?.customIso || new Date().toISOString();

			if (status === 'in_transit') {
				payload.eta = chosenTime;
				payload.timestamp = chosenTime;
			} else if (status === 'picked_up' || status === 'delivered') {
				payload.timestamp = chosenTime;
			} else if (status === 'failed_delivery') {
				payload.reason = options?.reason || 'customer_not_home';
				payload.next_attempt_date = options?.nextAttemptDate || defaultTomorrowDate();
			}

			const body = await api(`/dhl/api/shipments/${shipmentId}/status`, {
				method: 'POST',
				body: JSON.stringify(payload),
			});

			const updated: Shipment = body.data.shipment;
			shipments = shipments.map((s) => (s.shipment_id === shipmentId ? updated : s));
			if (selectedShipment?.shipment_id === shipmentId) {
				await openDetail(shipmentId, true);
			}

			if (body.data.warning) {
				warning = body.data.warning;
			} else if (body.data.printing_notified) {
				feedback = `${shipmentId} updated to ${formatLabel(updated.status)}, sent to control tower, and notified printing.`;
			} else {
				feedback = `${shipmentId} updated to ${formatLabel(updated.status)} and sent to control tower.`;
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

	async function reportShortage() {
		if (!shortageDate || selectedShortageIds.length === 0) return;
		mutationVersion += 1;
		reportingShortage = true;
		feedback = '';
		warning = '';
		errorMessage = '';

		try {
			const body = await api('/dhl/api/capacity/shortage', {
				method: 'POST',
				body: JSON.stringify({
					capacity_date: shortageDate,
					reason: 'Vans available, no drivers',
					shipment_ids: selectedShortageIds,
				}),
			});

			selectedShortageIds = [];
			shortageDropdownOpen = false;
			await loadShortages();
			if (selectedShipment) {
				await openDetail(selectedShipment.shipment_id, true);
			}

			if (body.data.warning) {
				warning = body.data.warning;
			} else {
				feedback = `Capacity shortage reported for ${shortageDate} (${body.data.affected_shipments.length} shipment(s) affected).`;
			}
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not report capacity shortage';
		} finally {
			reportingShortage = false;
		}
	}

	async function endShortage(date: string) {
		mutationVersion += 1;
		reportingShortage = true;
		feedback = '';
		warning = '';
		errorMessage = '';

		try {
			const payload: Record<string, string> = { capacity_date: date };
			if (endShortageEta) {
				payload.new_eta = new Date(endShortageEta).toISOString();
			}

			const body = await api('/dhl/api/capacity/shortage/end', {
				method: 'POST',
				body: JSON.stringify(payload),
			});

			await loadShipments();
			await loadShortages();
			if (selectedShipment) {
				await openDetail(selectedShipment.shipment_id, true);
			}

			if (body.data.warning) {
				warning = body.data.warning;
			} else {
				feedback = `Capacity shortage ended for ${date} and new ETAs set.`;
			}
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not end capacity shortage';
		} finally {
			reportingShortage = false;
		}
	}

	onMount(() => {
		selectedLeg = loadSavedFilter(
			LEG_FILTER_KEY,
			LEG_OPTIONS.map((o) => o.value),
		);
		selectedStatus = loadSavedFilter(
			STATUS_FILTER_KEY,
			STATUS_OPTIONS.map((o) => o.value),
		);
		endShortageEta = toLocalDateTimeInput(new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());

		loadShipments();
		loadShortages();

		const refreshTimer = setInterval(() => {
			if (!busyId && !reportingShortage) {
				loadShipments(true);
				loadShortages();
				refreshSelectedShipment();
			}
		}, REFRESH_INTERVAL_MS);

		return () => clearInterval(refreshTimer);
	});
</script>

<svelte:head>
	<title>DHL - Shipments</title>
</svelte:head>

<main>
	<header class="page-header">
		<div class="dhl-badge">DHL</div>
	</header>

	{#if feedback}
		<p class="success">{feedback}</p>
	{/if}
	{#if warning}
		<p class="warning">{warning}</p>
	{/if}
	{#if errorMessage || loadError}
		<p class="error">{errorMessage || loadError}</p>
	{/if}

	<div class="page-layout">
		<div class="shipments-column">
			<div class="filters">
				<div class="filter-group">
					<label for="leg-filter">Leg:</label>
					<select
						id="leg-filter"
						bind:value={selectedLeg}
						onchange={() => saveFilter(LEG_FILTER_KEY, selectedLeg)}
					>
						{#each LEG_OPTIONS as option}
							<option value={option.value}>{option.label}</option>
						{/each}
					</select>
				</div>

				<div class="filter-group">
					<label for="status-filter">Status:</label>
					<select
						id="status-filter"
						bind:value={selectedStatus}
						onchange={() => saveFilter(STATUS_FILTER_KEY, selectedStatus)}
					>
						{#each STATUS_OPTIONS as option}
							<option value={option.value}>{option.label}</option>
						{/each}
					</select>
				</div>
			</div>

			{#if isLoading}
				<p>Loading shipments...</p>
			{:else if shipments.length === 0}
				<p>No shipments yet.</p>
			{:else if visibleShipments.length === 0}
				<p>No shipments match the selected filters.</p>
			{:else}
				<table>
			<thead>
				<tr>
					<th>Shipment ID</th>
					<th>Reference</th>
					<th>Leg</th>
					<th>Status</th>
					<th>ETA</th>
					<th>Last update</th>
					<th>Actions</th>
				</tr>
			</thead>
			<tbody>
				{#each visibleShipments as shipment (shipment.shipment_id)}
					<tr>
						<td>
							<button class="link-btn" onclick={() => openDetail(shipment.shipment_id)}>
								{shipment.shipment_id}
							</button>
						</td>
						<td>{shipment.order_number}</td>
						<td>{formatLabel(shipment.leg)}</td>
						<td>{formatLabel(shipment.status)}</td>
						<td>{formatDate(shipment.eta)}</td>
						<td>{formatDate(shipment.updated_at)}</td>
						<td class="actions">
							{#if shipment.status !== 'delivered'}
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
											onchange={(e) => {
												if (e.currentTarget.value) {
													setStatus(shipment.shipment_id, 'picked_up', {
														customIso: new Date(e.currentTarget.value).toISOString(),
													});
												}
											}}
										/>
										<button
											class="arrow-btn"
											title="Pick a custom date/time for Picked up"
											disabled={busyId === shipment.shipment_id}
											onclick={(e) => openNativePicker(e.currentTarget)}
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
											onchange={(e) => {
												if (e.currentTarget.value) {
													setStatus(shipment.shipment_id, 'in_transit', {
														customIso: new Date(e.currentTarget.value).toISOString(),
													});
												}
											}}
										/>
										<button
											class="arrow-btn"
											title="Pick a custom ETA date/time for In transit"
											disabled={busyId === shipment.shipment_id}
											onclick={(e) => openNativePicker(e.currentTarget)}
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
											onchange={(e) => {
												if (e.currentTarget.value) {
													setStatus(shipment.shipment_id, 'delivered', {
														customIso: new Date(e.currentTarget.value).toISOString(),
													});
												}
											}}
										/>
										<button
											class="arrow-btn"
											title="Pick a custom date/time for Delivered"
											disabled={busyId === shipment.shipment_id}
											onclick={(e) => openNativePicker(e.currentTarget)}
										>
											▾
										</button>
									</span>

									<span class="problems-wrap">
										<button
											class="problems-btn"
											disabled={busyId === shipment.shipment_id}
											onclick={() =>
												(openProblemsId =
													openProblemsId === shipment.shipment_id ? '' : shipment.shipment_id)}
										>
											Problems ▾
										</button>

										{#if openProblemsId === shipment.shipment_id}
											<div class="problems-menu">
												<div class="menu-item-wrap">
													<input
														type="date"
														class="hidden-picker"
														tabindex="-1"
														aria-hidden="true"
														onchange={(e) => {
															if (e.currentTarget.value) {
																setStatus(shipment.shipment_id, 'failed_delivery', {
																	reason: 'customer_not_home',
																	nextAttemptDate: e.currentTarget.value,
																});
															}
														}}
													/>
													<button
														class="menu-item"
														onclick={(e) => openDatePicker(e.currentTarget, defaultTomorrowDate())}
													>
														Failed delivery: Not home (pick new date)
													</button>
												</div>

												<div class="menu-item-wrap">
													<input
														type="date"
														class="hidden-picker"
														tabindex="-1"
														aria-hidden="true"
														onchange={(e) => {
															if (e.currentTarget.value) {
																setStatus(shipment.shipment_id, 'failed_delivery', {
																	reason: 'incorrect_address',
																	nextAttemptDate: e.currentTarget.value,
																});
															}
														}}
													/>
													<button
														class="menu-item"
														onclick={(e) => openDatePicker(e.currentTarget, defaultTomorrowDate())}
													>
														Failed delivery: Wrong address (pick new date)
													</button>
												</div>

												<button
													class="menu-item"
													onclick={() => setStatus(shipment.shipment_id, 'unknown')}
												>
													Unknown status (package lost)
												</button>
											</div>
										{/if}
									</span>
								</div>
							{/if}
						</td>
					</tr>

					{#if loadingDetailId === shipment.shipment_id}
						<tr class="detail-row">
							<td colspan="7">Loading shipment details...</td>
						</tr>
					{:else if selectedShipment?.shipment_id === shipment.shipment_id}
						<tr class="detail-row">
							<td colspan="7">
								<div class="detail-card">
									<div class="detail-header">
										<h2>Shipment {selectedShipment.shipment_id}</h2>
										<button onclick={() => (selectedShipment = null)}>Close</button>
									</div>

									<div class="detail-grid">
										<div class="detail-left">
											<div>
												<p><strong>Order:</strong> {selectedShipment.order_number}</p>
												<p><strong>Product:</strong> {selectedShipment.product_type} ({selectedShipment.size}), {selectedShipment.weight_kg} kg</p>
												<p><strong>Status:</strong> {formatLabel(selectedShipment.status)}</p>
											</div>

											<div class="detail-history">
												<h3>Event history</h3>
												{#if selectedShipment.logs.length === 0}
													<p>No events logged yet.</p>
												{:else}
													<ul class="log-list">
														{#each selectedShipment.logs as log}
															<li>
																<strong>{formatLabel(log.event_type)}:</strong> {formatDate(log.created_at)}{#if log.event_type === 'delivery_failed' && log.reason} ({formatLabel(log.reason)}{#if log.next_attempt_date}, retry {log.next_attempt_date}{/if}){:else if log.event_type === 'shipment_unknown' && log.reason} ({formatLabel(log.reason)}){/if}
															</li>
														{/each}
													</ul>
												{/if}
											</div>
										</div>

										<div class="detail-right">
											<div class="detail-group">
												<p><strong>Route:</strong> {formatLabel(selectedShipment.leg)}</p>
											</div>

											<div class="detail-group">
												<p><strong>Pickup:</strong> {formatAddress(selectedShipment.pickup_address)}</p>
												<p><strong>Delivery:</strong> {formatAddress(selectedShipment.delivery_address)}</p>
											</div>

											<div class="detail-group">
												<p><strong>ETA:</strong> {formatDate(selectedShipment.eta)}</p>
												{#if selectedShipment.status === 'in_transit'}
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
												{:else}
													<p class="muted">ETA can only be updated while in transit.</p>
												{/if}
											</div>

											<div class="detail-group">
												{#if selectedShipment.delivered_at}
													<p><strong>Delivered at:</strong> {formatDate(selectedShipment.delivered_at)}</p>
												{:else}
													<p><strong>Delivered at:</strong></p>
													<p class="muted">Not delivered yet.</p>
												{/if}
											</div>
										</div>
									</div>
								</div>
							</td>
						</tr>
					{/if}
				{/each}
			</tbody>
		</table>
			{/if}
		</div>

		<aside class="shortage-card">
			<div class="shortage-header">
				<h2>Capacity shortages</h2>
			</div>

			<div class="shortage-body">
				<div class="shortage-form">
					<label class="field-label">
						Shortage date:
						<input type="date" bind:value={shortageDate} />
					</label>

					<div class="dropdown-wrap">
						<span class="field-label">Affected shipments:</span>
						{#if openShipments.length === 0}
							<p class="muted">No open shipments available.</p>
						{:else}
							<button
								type="button"
								class="dropdown-trigger"
								onclick={() => (shortageDropdownOpen = !shortageDropdownOpen)}
							>
								{#if selectedShortageIds.length === 0}
									Select shipments ▾
								{:else}
									{selectedShortageIds.length} shipment(s) selected ▾
								{/if}
							</button>

							{#if shortageDropdownOpen}
								<div class="dropdown-menu">
									{#each openShipments as s (s.shipment_id)}
										<label class="dropdown-option">
											<input
												type="checkbox"
												checked={selectedShortageIds.includes(s.shipment_id)}
												onchange={() => toggleShortageShipment(s.shipment_id)}
											/>
											<span>{s.shipment_id} ({s.order_number})</span>
										</label>
									{/each}
								</div>
							{/if}
						{/if}
					</div>

					<button
						class="problems-btn"
						disabled={reportingShortage || !shortageDate || selectedShortageIds.length === 0}
						onclick={reportShortage}
					>
						Report capacity shortage
					</button>
				</div>

				{#if shortages.length > 0}
					<div class="active-shortages">
						<h3>Active shortages</h3>
						<ul class="shortage-list">
							{#each shortages as shortage}
								<li class="shortage-item">
									<div>
										<strong>{shortage.capacity_date}:</strong> {shortage.reason}
									</div>
									<div class="muted">
										Affected: {shortage.affected_shipments.map((s) => `${s.shipment_id} (${s.order_number})`).join(', ')}
									</div>
									<div class="end-shortage-controls">
										<label class="eta-label">
											New ETA:
											<input
												type="datetime-local"
												bind:value={endShortageEta}
											/>
										</label>
										<button
											class="end-shortage-btn"
											disabled={reportingShortage}
											onclick={() => endShortage(shortage.capacity_date)}
										>
											End shortage
										</button>
									</div>
								</li>
							{/each}
						</ul>
					</div>
				{/if}
			</div>
		</aside>
	</div>
</main>

<style>
	:global(body) {
		background: #ffffff;
		color: #111827;
		margin: 0;
	}

	main {
		font-family: system-ui, sans-serif;
		max-width: 1400px;
		margin: 2rem auto;
		padding: 0 1.25rem;
	}

	.page-header {
		margin-bottom: 1.5rem;
	}

	.filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 1rem;
		margin-bottom: 0.75rem;
		font-size: 0.9rem;
	}

	.filter-group {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.filter-group select {
		padding: 0.3rem 0.5rem;
		border: 1px solid #d1d5db;
		border-radius: 4px;
		background: #ffffff;
	}

	.dhl-badge {
		display: inline-block;
		padding: 0.25rem 0.75rem;
		background: #ffcc00;
		color: #b52b2b;
		font-size: 1.5rem;
		font-weight: 800;
		letter-spacing: 0.04em;
	}

	.page-layout {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 320px;
		gap: 1.5rem;
		align-items: start;
	}

	.shipments-column {
		min-width: 0;
	}

	table {
		width: 100%;
		border-collapse: collapse;
	}

	thead tr {
		border-bottom: 1px solid #d1d5db;
	}

	th {
		white-space: nowrap;
	}

	th,
	td {
		text-align: left;
		padding: 0.65rem 0.75rem;
		border-bottom: 1px solid #e5e7eb;
	}

	.actions {
		vertical-align: middle;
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

	.split-btn button {
		background: #f9fafb;
		color: #111827;
		border: 1px solid #9ca3af;
		cursor: pointer;
	}

	.split-btn button:hover:not(:disabled) {
		background: #f3f4f6;
	}

	.arrow-btn {
		border-left: none;
		padding: 0.25rem 0.4rem;
		cursor: pointer;
	}

	.problems-wrap {
		position: relative;
		display: inline-block;
	}

	.problems-btn {
		background: #c94a4a;
		color: #ffffff;
		border: 1px solid #b53d3d;
		font-weight: 500;
		cursor: pointer;
	}

	.problems-btn:hover:not(:disabled) {
		background: #b53d3d;
	}

	.problems-btn:disabled {
		cursor: not-allowed;
	}

	.problems-menu {
		position: absolute;
		right: 0;
		top: calc(100% + 4px);
		z-index: 20;
		min-width: 270px;
		background: #fff;
		border: 1px solid #d1d5db;
		box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
		display: flex;
		flex-direction: column;
		padding: 0.25rem;
		gap: 0.2rem;
	}

	.menu-item-wrap {
		position: relative;
	}

	.menu-item {
		width: 100%;
		text-align: left;
		background: #ffffff;
		color: #111827;
		border: 1px solid transparent;
		padding: 0.35rem 0.5rem;
		cursor: pointer;
	}

	.menu-item:hover {
		background: #f3f4f6;
	}

	button,
	input {
		padding: 0.3rem 0.55rem;
		font-size: 0.85rem;
		border-radius: 0;
	}

	input {
		border: 1px solid #9ca3af;
		background: #ffffff;
		color: #111827;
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
		color: #a83232;
		font-weight: 500;
		text-decoration: underline;
		cursor: pointer;
		padding: 0;
		font-size: inherit;
	}

	.detail-row td {
		padding: 0.5rem 0.5rem 0.75rem;
		background: #f8f9fa;
	}

	.detail-card {
		padding: 0.85rem 1.1rem;
		border: 1px solid #d1d5db;
		background: #fff;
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
		gap: 1rem 2rem;
		align-items: start;
	}

	.detail-grid p {
		margin: 0.25rem 0;
	}

	.detail-left {
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}

	.detail-history h3 {
		margin: 0 0 0.4rem;
	}

	.detail-right {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.detail-group p {
		margin: 0.2rem 0;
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

	.shortage-card {
		position: sticky;
		top: 1rem;
	}

	.shortage-header {
		padding: 0.65rem 0;
		border-bottom: 1px solid #d1d5db;
	}

	.shortage-header h2 {
		margin: 0;
		font-size: 1rem;
		font-weight: 700;
	}

	.shortage-body {
		padding: 1rem 0;
	}

	.active-shortages {
		margin-top: 1rem;
		padding-top: 0.85rem;
		border-top: 1px solid #d1d5db;
	}

	.active-shortages h3 {
		margin: 0 0 0.5rem;
		font-size: 0.85rem;
		color: #374151;
	}

	.shortage-list {
		list-style: none;
		padding-left: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.shortage-form {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		align-items: stretch;
	}

	.field-label {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		font-size: 0.85rem;
		font-weight: 500;
	}

	.dropdown-wrap {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.dropdown-trigger {
		width: 100%;
		text-align: left;
		background: #ffffff;
		border: 1px solid #9ca3af;
		padding: 0.35rem 0.55rem;
		cursor: pointer;
	}

	.dropdown-menu {
		border: 1px solid #9ca3af;
		background: #ffffff;
		max-height: 180px;
		overflow-y: auto;
		padding: 0.35rem;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.dropdown-option {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.85rem;
		padding: 0.2rem 0.25rem;
		cursor: pointer;
	}

	.dropdown-option:hover {
		background: #f3f4f6;
	}

	.shortage-item {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		font-size: 0.85rem;
	}

	.shortage-item + .shortage-item {
		padding-top: 0.65rem;
		border-top: 1px solid #e5e7eb;
	}

	.end-shortage-controls {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		margin-top: 0.25rem;
	}

	.end-shortage-btn {
		background: #e6b400;
		color: #ffffff;
		border: 1px solid #cca000;
		font-weight: 600;
		cursor: pointer;
	}

	.end-shortage-btn:hover:not(:disabled) {
		background: #d4a600;
	}

	.end-shortage-btn:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.eta-label {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		font-size: 0.85rem;
		font-weight: 500;
	}

	.muted {
		color: #666;
		font-size: 0.85rem;
	}

	@media (max-width: 960px) {
		.page-layout {
			grid-template-columns: 1fr;
		}

		.shortage-card {
			position: static;
		}
	}
</style>
