import type { OrderTracking } from './orders';

// US-WS-10: the control tower's status of an order (contracts.md, section 3) in words a customer understands

// US-CT-23: My orders asks the control tower again every 30 seconds, so a changed promised date
// (or a new status) shows up within a minute without reloading the page
export const TRACKING_REFRESH_MS = 30_000;

const STATUS_LABELS: Record<string, string> = {
	received_reserved: 'Order received',
	sent_to_print: 'Being printed',
	printed_ready: 'Printed, ready to ship',
	picked_up: 'Picked up by DHL',
	in_transit: 'On its way',
	delivered: 'Delivered'
};

// The steps an order goes through, in order, for the progress bar on the order page
export const STATUS_STEPS = Object.keys(STATUS_LABELS);

// How far an order is: 0 for "Order received" up to the last step for "Delivered".
// -1 when the control tower cannot be reached or sends a status we do not know.
export function statusStep(tracking: OrderTracking): number {
	if (!tracking.available) return -1;
	if (tracking.status === null) return 0;
	return STATUS_STEPS.indexOf(tracking.status);
}

// The step names as the customer sees them
export function stepLabel(step: string): string {
	return STATUS_LABELS[step] ?? step;
}

// Open problems on an order (contracts.md, section 3, exceptions), told to the customer
const EXCEPTION_LABELS: Record<string, string> = {
	print_breakdown: 'Printing is delayed',
	failed_delivery: 'Delivery attempt failed',
	shipment_unknown: 'Delivery is delayed',
	in_customs: 'Waiting for stock (customs)',
	carrier_capacity_shortage: 'Delivery may be late',
	out_of_stock: 'Waiting for stock'
};

export function statusLabel(tracking: OrderTracking): string {
	if (!tracking.available) return 'Status not available right now';
	if (tracking.status === null) return 'Order received';
	return STATUS_LABELS[tracking.status] ?? tracking.status.replaceAll('_', ' ');
}

export function exceptionLabels(tracking: OrderTracking): string[] {
	return tracking.open_exceptions.map((code) => EXCEPTION_LABELS[code] ?? code.replaceAll('_', ' '));
}

// The promised date the customer sees: the control tower's when it knows one, because it can change (US-CT-23)
export function promisedDate(order: { promised_delivery_date: string; tracking: OrderTracking }): string {
	return order.tracking.promised_delivery_date ?? order.promised_delivery_date;
}

// The date the customer was promised when ordering, when the control tower has moved it since (US-CT-23).
// null when the promise is unchanged or the control tower is not reachable.
export function originalPromisedDate(order: { promised_delivery_date: string; tracking: OrderTracking }): string | null {
	const current = promisedDate(order);
	return current !== order.promised_delivery_date ? order.promised_delivery_date : null;
}
