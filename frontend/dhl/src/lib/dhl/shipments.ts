export const PROGRESS_STEPS = ['Booked', 'Picked up', 'In transit', 'Delivered'];

export const LEG_OPTIONS = [
	{ value: 'all', label: 'All legs' },
	{ value: 'hk_to_warehouse', label: 'HK > Warehouse' },
	{ value: 'warehouse_to_printing', label: 'Warehouse > Printing' },
	{ value: 'print_to_customer', label: 'Printing > Customer' },
];

export const STATUS_OPTIONS = [
	{ value: 'all', label: 'All statuses' },
	{ value: 'booked', label: 'Booked' },
	{ value: 'picked_up', label: 'Picked up' },
	{ value: 'in_transit', label: 'In transit' },
	{ value: 'delivered', label: 'Delivered' },
	{ value: 'failed_delivery', label: 'Failed delivery' },
	{ value: 'unknown', label: 'Unknown' },
	{ value: 'stuck_in_customs', label: 'Stuck in customs' },
];

export function isProblemStatus(status: string): boolean {
	return status === 'failed_delivery' || status === 'unknown' || status === 'stuck_in_customs';
}

export function getProgressStep(status: string): number {
	if (status === 'booked') return 1;
	if (status === 'picked_up') return 2;
	if (status === 'in_transit' || isProblemStatus(status)) return 3;
	if (status === 'delivered') return 4;
	return 1;
}

export function getStepBarClass(status: string, stepIndex: number, hasShortage = false): string {
	const activeShortage = hasShortage && status !== 'delivered';
	if ((isProblemStatus(status) || activeShortage) && stepIndex === 2) return 'bg-[#d50029]';
	if (status === 'delivered') return 'bg-[#16A34A]';
	if (stepIndex + 1 <= getProgressStep(status)) return 'bg-[#FFCC00]';
	return 'bg-gray-200';
}

export function getStepLabel(
	status: string,
	label: string,
	stepIndex: number,
	hasShortage = false,
): string {
	if (status === 'failed_delivery' && stepIndex === 2) return 'Delivery failed';
	if (status === 'unknown' && stepIndex === 2) return 'Package lost';
	if (status === 'stuck_in_customs' && stepIndex === 2) return 'Stuck in customs';
	if (hasShortage && status !== 'delivered' && stepIndex === 2) return 'Capacity shortage';
	return label;
}

export function hasExtraShortageLabel(
	status: string,
	stepIndex: number,
	hasShortage = false,
): boolean {
	return stepIndex === 2 && hasShortage && isProblemStatus(status);
}

export function getStepLabelClass(status: string, stepIndex: number, hasShortage = false): string {
	const activeShortage = hasShortage && status !== 'delivered';
	if ((isProblemStatus(status) || activeShortage) && stepIndex === 2) return 'font-bold text-[#d50029]';
	if (stepIndex + 1 <= getProgressStep(status)) return 'font-bold text-gray-900';
	return 'text-gray-400';
}

export function formatLabel(value: string): string {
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
