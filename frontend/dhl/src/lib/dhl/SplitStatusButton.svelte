<script lang="ts">
	let {
		label,
		pickerTitle,
		disabled = false,
		onSelectNow,
		onSelectCustom,
	}: {
		label: string;
		pickerTitle: string;
		disabled?: boolean;
		onSelectNow: () => void;
		onSelectCustom: (isoString: string) => void;
	} = $props();

	let pickerInput: HTMLInputElement | undefined;

	function toLocalDateTimeInput(date: Date): string {
		const pad = (n: number) => String(n).padStart(2, '0');
		return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
	}

	function openPicker() {
		if (!pickerInput) return;
		pickerInput.value = toLocalDateTimeInput(new Date());
		if (typeof pickerInput.showPicker === 'function') {
			pickerInput.showPicker();
		} else {
			pickerInput.click();
		}
	}
</script>

<span class="inline-flex relative rounded overflow-hidden border border-gray-300 bg-white">
	<button
		type="button"
		{disabled}
		onclick={onSelectNow}
		class="px-3 py-1.5 bg-white text-[#1A1A1A] font-medium hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
	>
		{label}
	</button>
	<input
		bind:this={pickerInput}
		type="datetime-local"
		class="sr-only"
		tabindex="-1"
		aria-hidden="true"
		onchange={(e) => {
			if (e.currentTarget.value) {
				onSelectCustom(new Date(e.currentTarget.value).toISOString());
			}
		}}
	/>
	<button
		type="button"
		title={pickerTitle}
		aria-label={pickerTitle}
		{disabled}
		onclick={openPicker}
		class="px-2 py-1.5 bg-white border-l border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
	>
		▾
	</button>
</span>
