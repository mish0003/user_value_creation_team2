import type { OrderTracking } from './orders';

// US-WS-10: the control tower's status of an order (contracts.md, section 3) in words a customer understands

const STATUS_LABELS: Record<string, string> = {
	received_reserved: 'Order received',
	sent_to_print: 'Being printed',
	printed_ready: 'Printed, ready to ship',
	in_transit: 'On its way',
	delivered: 'Delivered'
};

// Open problems on an order (contracts.md, section 3, exceptions), told to the customer
const EXCEPTION_LABELS: Record<string, string> = {
	print_breakdown: 'Printing is delayed',
	failed_delivery: 'Delivery attempt failed',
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
