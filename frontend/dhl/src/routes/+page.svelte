<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/api.js';
	import DhlLogo from '#lib/dhl/DhlLogo.svelte';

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
	let shortagePanelOpen = $state(false);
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
	const PROGRESS_STEPS = ['Booked', 'Picked up', 'In transit', 'Delivered'];

	const LEG_OPTIONS = [
		{ value: 'all', label: 'All legs' },
		{ value: 'hk_to_warehouse', label: 'HK > Warehouse' },
		{ value: 'warehouse_to_printing', label: 'Warehouse > Printing' },
		{ value: 'print_to_customer', label: 'Printing > Customer' },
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
	let problemCount = $derived(
		shipments.filter((s) => s.status === 'failed_delivery' || s.status === 'unknown').length,
	);
	let deliveredCount = $derived(shipments.filter((s) => s.status === 'delivered').length);

	let visibleShipments = $derived(
		shipments.filter((s) => {
			const matchesLeg = selectedLeg === 'all' || s.leg === selectedLeg;
			const matchesStatus = selectedStatus === 'all' || s.status === selectedStatus;
			return matchesLeg && matchesStatus;
		}),
	);

	function getProgressStep(status: string): number {
		if (status === 'booked') return 1;
		if (status === 'picked_up') return 2;
		if (status === 'in_transit' || status === 'failed_delivery' || status === 'unknown') return 3;
		if (status === 'delivered') return 4;
		return 1;
	}

	function getStepBarClass(status: string, stepIndex: number): string {
		const isProblem = status === 'failed_delivery' || status === 'unknown';
		if (isProblem && stepIndex === 2) return 'bg-[#D40511]';
		if (status === 'delivered') return 'bg-[#16A34A]';
		if (stepIndex + 1 <= getProgressStep(status)) return 'bg-[#FFCC00]';
		return 'bg-gray-200';
	}

	function getStepLabel(status: string, label: string, stepIndex: number): string {
		if (status === 'failed_delivery' && stepIndex === 2) return 'Delivery failed';
		if (status === 'unknown' && stepIndex === 2) return 'Package lost';
		return label;
	}

	function getStepLabelClass(status: string, stepIndex: number): string {
		const isProblem = status === 'failed_delivery' || status === 'unknown';
		if (isProblem && stepIndex === 2) return 'font-bold text-[#D40511]';
		if (stepIndex + 1 <= getProgressStep(status)) return 'font-bold text-gray-900';
		return 'text-gray-400';
	}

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
			hk_to_warehouse: 'HK > Warehouse',
			warehouse_to_printing: 'Warehouse > Printing',
			print_to_customer: 'Printing > Customer',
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

<div class="min-h-screen bg-[#F2F2F2] text-[#1A1A1A] font-sans">
	<header class="bg-[#FFCC00] border-b border-[#E5B800]">
		<div class="max-w-[1320px] mx-auto px-6 py-5 space-y-4">
			<div class="flex items-center">
				<DhlLogo />
			</div>

			<div class="bg-white rounded shadow-sm p-3.5 flex flex-wrap items-center justify-between gap-3">
				<div class="flex flex-wrap items-center gap-4 text-xs">
					<label class="flex items-center gap-2 font-semibold text-[#1A1A1A]">
						<span>Transport leg</span>
						<select
							id="leg-filter"
							bind:value={selectedLeg}
							onchange={() => saveFilter(LEG_FILTER_KEY, selectedLeg)}
							class="border border-gray-300 rounded px-3 py-1.5 font-normal bg-white text-[#1A1A1A]"
						>
							{#each LEG_OPTIONS as option}
								<option value={option.value}>{option.label}</option>
							{/each}
						</select>
					</label>

					<label class="flex items-center gap-2 font-semibold text-[#1A1A1A]">
						<span>Status</span>
						<select
							id="status-filter"
							bind:value={selectedStatus}
							onchange={() => saveFilter(STATUS_FILTER_KEY, selectedStatus)}
							class="border border-gray-300 rounded px-3 py-1.5 font-normal bg-white text-[#1A1A1A]"
						>
							{#each STATUS_OPTIONS as option}
								<option value={option.value}>{option.label}</option>
							{/each}
						</select>
					</label>
				</div>

				<div class="flex items-center gap-5 text-xs font-semibold text-[#1A1A1A]">
					<span>Open: {openShipments.length}</span>
					<span>Problems: {problemCount}</span>
					<span>Delivered: {deliveredCount}</span>
				</div>
			</div>
		</div>
	</header>

	<main class="max-w-[1320px] mx-auto px-6 py-6 space-y-4">
		{#if feedback}
			<p class="bg-white border border-gray-200 rounded px-4 py-2.5 text-xs font-medium text-[#1b5e20]">
				{feedback}
			</p>
		{/if}
		{#if warning}
			<p class="bg-white border border-gray-200 rounded px-4 py-2.5 text-xs font-medium text-[#9a5b00]">
				{warning}
			</p>
		{/if}
		{#if errorMessage || loadError}
			<p class="bg-white border border-gray-200 rounded px-4 py-2.5 text-xs font-medium text-[#b00020]">
				{errorMessage || loadError}
			</p>
		{/if}

		<div class="grid grid-cols-1 lg:grid-cols-[1fr_330px] gap-6 items-start">
			<div class="space-y-3.5 min-w-0">
				{#if isLoading}
					<div class="bg-white rounded shadow-sm border border-gray-200 p-6 text-xs text-gray-600">
						Loading shipments...
					</div>
				{:else if shipments.length === 0}
					<div class="bg-white rounded shadow-sm border border-gray-200 p-6 text-xs text-gray-600">
						No shipments yet.
					</div>
				{:else if visibleShipments.length === 0}
					<div class="bg-white rounded shadow-sm border border-gray-200 p-6 text-xs text-gray-600">
						No shipments match the selected filters.
					</div>
				{:else}
					{#each visibleShipments as shipment (shipment.shipment_id)}
						<article class="bg-white rounded shadow-sm border border-gray-200 p-5 space-y-4">
							<div class="flex flex-wrap items-center justify-between gap-2">
								<div class="flex items-center gap-3">
									<button
										type="button"
										onclick={() => openDetail(shipment.shipment_id)}
										class="text-base font-extrabold text-[#D40511] underline cursor-pointer bg-transparent border-0 p-0"
									>
										{shipment.shipment_id}
									</button>
									<span class="text-xs font-semibold text-gray-600">{shipment.order_number}</span>
								</div>
								<div class="text-xs text-gray-600">
									<strong class="text-[#1A1A1A]">{formatLabel(shipment.leg)}</strong> · ETA {formatDate(shipment.eta)}
								</div>
							</div>

							<div class="grid grid-cols-4 gap-2 pt-1">
								{#each PROGRESS_STEPS as label, idx}
									<div class="space-y-1">
										<div class="h-1.5 rounded-sm {getStepBarClass(shipment.status, idx)}"></div>
										<div class="text-[11px] {getStepLabelClass(shipment.status, idx)}">
											{getStepLabel(shipment.status, label, idx)}
										</div>
									</div>
								{/each}
							</div>

							{#if shipment.status !== 'delivered'}
								<div class="pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2 text-xs">
									<div class="flex flex-wrap gap-2">
										{#if shipment.status === 'booked'}
											<span class="inline-flex relative rounded overflow-hidden border border-gray-300 bg-white">
												<button
													type="button"
													disabled={busyId === shipment.shipment_id}
													onclick={() => setStatus(shipment.shipment_id, 'picked_up')}
													class="px-3 py-1.5 bg-white text-[#1A1A1A] font-medium hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
												>
													Picked up
												</button>
												<input
													type="datetime-local"
													class="sr-only"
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
													type="button"
													title="Pick a custom date/time for Picked up"
													disabled={busyId === shipment.shipment_id}
													onclick={(e) => openNativePicker(e.currentTarget)}
													class="px-2 py-1.5 bg-white border-l border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
												>
													▾
												</button>
											</span>
										{/if}

										{#if shipment.status === 'booked' || shipment.status === 'picked_up' || shipment.status === 'failed_delivery' || shipment.status === 'unknown'}
											<span class="inline-flex relative rounded overflow-hidden border border-gray-300 bg-white">
												<button
													type="button"
													disabled={busyId === shipment.shipment_id}
													onclick={() => setStatus(shipment.shipment_id, 'in_transit')}
													class="px-3 py-1.5 bg-white text-[#1A1A1A] font-medium hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
												>
													In transit
												</button>
												<input
													type="datetime-local"
													class="sr-only"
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
													type="button"
													title="Pick a custom ETA date/time for In transit"
													disabled={busyId === shipment.shipment_id}
													onclick={(e) => openNativePicker(e.currentTarget)}
													class="px-2 py-1.5 bg-white border-l border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
												>
													▾
												</button>
											</span>
										{/if}

										<span class="inline-flex relative rounded overflow-hidden border border-gray-300 bg-white">
											<button
												type="button"
												disabled={busyId === shipment.shipment_id}
												onclick={() => setStatus(shipment.shipment_id, 'delivered')}
												class="px-3 py-1.5 bg-white text-[#1A1A1A] font-medium hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
											>
												Delivered
											</button>
											<input
												type="datetime-local"
												class="sr-only"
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
												type="button"
												title="Pick a custom date/time for Delivered"
												disabled={busyId === shipment.shipment_id}
												onclick={(e) => openNativePicker(e.currentTarget)}
												class="px-2 py-1.5 bg-white border-l border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
											>
												▾
											</button>
										</span>
									</div>

									<div class="relative">
										<button
											type="button"
											disabled={busyId === shipment.shipment_id}
											onclick={() =>
												(openProblemsId =
													openProblemsId === shipment.shipment_id ? '' : shipment.shipment_id)}
											class="px-3 py-1.5 rounded bg-[#D40511] text-white font-bold hover:bg-[#b0040e] disabled:opacity-50 cursor-pointer"
										>
											Report problem ▾
										</button>

										{#if openProblemsId === shipment.shipment_id}
											<div class="absolute right-0 mt-1 w-72 bg-white border border-gray-200 rounded shadow-md p-1 z-20 flex flex-col gap-0.5">
												<div class="relative">
													<input
														type="date"
														class="sr-only"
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
														type="button"
														onclick={(e) => openDatePicker(e.currentTarget, defaultTomorrowDate())}
														class="w-full text-left px-2.5 py-1.5 rounded bg-white text-[#1A1A1A] hover:bg-gray-100 cursor-pointer"
													>
														Failed delivery: Not home (pick new date)
													</button>
												</div>

												<div class="relative">
													<input
														type="date"
														class="sr-only"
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
														type="button"
														onclick={(e) => openDatePicker(e.currentTarget, defaultTomorrowDate())}
														class="w-full text-left px-2.5 py-1.5 rounded bg-white text-[#1A1A1A] hover:bg-gray-100 cursor-pointer"
													>
														Failed delivery: Wrong address (pick new date)
													</button>
												</div>

												<button
													type="button"
													onclick={() => setStatus(shipment.shipment_id, 'unknown')}
													class="w-full text-left px-2.5 py-1.5 rounded bg-white text-[#1A1A1A] hover:bg-gray-100 cursor-pointer"
												>
													Unknown status (package lost)
												</button>
											</div>
										{/if}
									</div>
								</div>
							{/if}

							{#if loadingDetailId === shipment.shipment_id}
								<div class="pt-4 border-t border-gray-100 text-xs text-gray-600">
									Loading shipment details...
								</div>
							{:else if selectedShipment?.shipment_id === shipment.shipment_id}
								<div class="pt-4 border-t border-gray-100 grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
									<div class="space-y-3">
										<div>
											<div class="font-semibold text-[#1A1A1A]">Product & weight</div>
											<div class="text-gray-600 mt-0.5">
												{selectedShipment.product_type} ({selectedShipment.size}), {selectedShipment.weight_kg} kg
											</div>
										</div>
										<div>
											<div class="font-semibold text-[#1A1A1A]">Pickup address</div>
											<div class="text-gray-600 mt-0.5">
												{formatAddress(selectedShipment.pickup_address)}
											</div>
										</div>
										<div>
											<div class="font-semibold text-[#1A1A1A]">Delivery address</div>
											<div class="text-gray-600 mt-0.5">
												{formatAddress(selectedShipment.delivery_address)}
											</div>
										</div>
									</div>

									<div class="space-y-4 md:border-l md:border-gray-100 md:pl-6">
										<div>
											<div class="font-semibold text-[#1A1A1A] mb-1.5">Event history</div>
											{#if selectedShipment.logs.length === 0}
												<div class="text-gray-600">No events logged yet.</div>
											{:else}
												<ul class="space-y-1.5">
													{#each selectedShipment.logs as log}
														<li class="flex items-start justify-between gap-2 pb-1.5 border-b border-gray-100 last:border-b-0 last:pb-0">
															<div>
																<span class="text-gray-600">{formatLabel(log.event_type)}</span>
																{#if log.event_type === 'delivery_failed' && log.reason}
																	<div class="text-gray-600 mt-0.5">
																		{formatLabel(log.reason)}{#if log.next_attempt_date}, retry {log.next_attempt_date}{/if}
																	</div>
																{:else if log.event_type === 'shipment_unknown' && log.reason}
																	<div class="text-gray-600 mt-0.5">{formatLabel(log.reason)}</div>
																{/if}
															</div>
															<span class="text-gray-500 shrink-0">{formatDate(log.created_at)}</span>
														</li>
													{/each}
												</ul>
											{/if}
										</div>

										<div>
											<div class="font-semibold text-[#1A1A1A] mb-1.5">Expected delivery (ETA)</div>
											{#if selectedShipment.status === 'in_transit'}
												<div class="flex flex-wrap items-center gap-2">
													<input
														type="datetime-local"
														aria-label="Update ETA"
														bind:value={editEtaValue}
														class="border border-gray-300 rounded px-2.5 py-1.5 bg-white text-[#1A1A1A]"
													/>
													<button
														type="button"
														disabled={busyId === selectedShipment.shipment_id || !editEtaValue}
														onclick={() => selectedShipment && saveEta(selectedShipment.shipment_id)}
														class="px-3 py-1.5 rounded border border-gray-300 bg-white text-[#1A1A1A] font-medium hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
													>
														Update ETA
													</button>
												</div>
											{:else}
												<div class="text-gray-600">
													{formatDate(selectedShipment.eta)} (ETA can only be edited while in transit)
												</div>
											{/if}
										</div>
									</div>
								</div>
							{/if}
						</article>
					{/each}
				{/if}
			</div>

			<aside class="bg-white rounded shadow-sm border border-gray-200 text-xs overflow-hidden lg:sticky lg:top-4">
				<button
					type="button"
					onclick={() => (shortagePanelOpen = !shortagePanelOpen)}
					aria-expanded={shortagePanelOpen}
					class="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-gray-50 cursor-pointer"
				>
					<span class="text-sm font-bold text-[#1A1A1A]">
						Capacity shortages{#if shortages.length > 0} ({shortages.length} active){/if}
					</span>
					<span class="text-gray-500 text-xs">{shortagePanelOpen ? '▴' : '▾'}</span>
				</button>

				{#if shortagePanelOpen}
					<div class="px-5 pb-5 pt-4 border-t border-gray-100 space-y-5">
						<div class="space-y-3">
							<div class="font-semibold text-[#1A1A1A]">Report a shortage</div>

							<label class="block space-y-1">
								<span class="text-gray-600">Shortage date</span>
								<input
									type="date"
									bind:value={shortageDate}
									class="w-full border border-gray-300 rounded px-3 py-1.5 bg-white text-[#1A1A1A]"
								/>
							</label>

							<div class="space-y-1">
								<span class="text-gray-600 block">Affected shipments</span>
								{#if openShipments.length === 0}
									<p class="text-gray-600">No open shipments available.</p>
								{:else}
									<button
										type="button"
										onclick={() => (shortageDropdownOpen = !shortageDropdownOpen)}
										class="w-full flex items-center justify-between border border-gray-300 rounded px-3 py-1.5 bg-white text-[#1A1A1A] hover:bg-gray-50 cursor-pointer"
									>
										<span>
											{#if selectedShortageIds.length === 0}
												Select shipments
											{:else}
												{selectedShortageIds.length} shipment(s) selected
											{/if}
										</span>
										<span class="text-gray-500">▾</span>
									</button>

									{#if shortageDropdownOpen}
										<div class="border border-gray-200 rounded p-2 max-h-44 overflow-y-auto space-y-1 bg-white">
											{#each openShipments as s (s.shipment_id)}
												<label class="flex items-center gap-2 text-gray-700 hover:bg-gray-50 px-1.5 py-1 rounded cursor-pointer">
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
								type="button"
								disabled={reportingShortage || !shortageDate || selectedShortageIds.length === 0}
								onclick={reportShortage}
								class="w-full py-2 rounded bg-[#D40511] text-white font-bold hover:bg-[#b0040e] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
							>
								Report capacity shortage
							</button>
						</div>

						{#if shortages.length > 0}
							<div class="pt-4 border-t border-gray-100 space-y-3">
								<div class="font-semibold text-[#1A1A1A]">Active shortages</div>
								<ul class="space-y-4">
									{#each shortages as shortage}
										<li class="space-y-3 pb-4 border-b border-gray-100 last:border-b-0 last:pb-0">
											<div class="space-y-0.5">
												<div class="font-semibold text-[#1A1A1A]">{shortage.capacity_date}</div>
												<div class="text-gray-600">{shortage.reason}</div>
											</div>

											<div class="space-y-1">
												<div class="font-semibold text-[#1A1A1A]">Affected shipments:</div>
												<ul class="space-y-1">
													{#each shortage.affected_shipments as affected}
														<li class="flex items-center justify-between py-1 border-b border-gray-100 last:border-b-0">
															<span class="text-gray-700">{affected.shipment_id}</span>
															<span class="text-gray-600">{affected.order_number}</span>
														</li>
													{/each}
												</ul>
											</div>

											<label class="block space-y-1">
												<span class="font-semibold text-[#1A1A1A]">New ETA for affected shipments</span>
												<input
													type="datetime-local"
													bind:value={endShortageEta}
													class="w-full border border-gray-300 rounded px-2.5 py-1.5 bg-white text-[#1A1A1A]"
												/>
											</label>

											<button
												type="button"
												disabled={reportingShortage}
												onclick={() => endShortage(shortage.capacity_date)}
												class="w-full py-1.5 rounded border border-gray-300 bg-white text-[#1A1A1A] font-medium hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
											>
												End shortage
											</button>
										</li>
									{/each}
								</ul>
							</div>
						{/if}
					</div>
				{/if}
			</aside>
		</div>
	</main>
</div>
