import { describe, it, expect } from 'vitest';
import {
	PROGRESS_STEPS,
	formatLabel,
	getProgressStep,
	getStepBarClass,
	getStepLabel,
	getStepLabelClass,
	hasExtraShortageLabel,
} from './shipments.js';

describe('DHL shipment helpers', () => {
	it('maps shipment statuses to the right progress step', () => {
		expect(getProgressStep('booked')).toBe(1);
		expect(getProgressStep('picked_up')).toBe(2);
		expect(getProgressStep('in_transit')).toBe(3);
		expect(getProgressStep('failed_delivery')).toBe(3);
		expect(getProgressStep('unknown')).toBe(3);
		expect(getProgressStep('stuck_in_customs')).toBe(3);
		expect(getProgressStep('delivered')).toBe(4);
	});

	it('turns all 4 progress bars green when delivered', () => {
		for (let i = 0; i < PROGRESS_STEPS.length; i++) {
			expect(getStepBarClass('delivered', i)).toBe('bg-[#16A34A]');
		}
	});

	it('highlights step 3 in red for failed delivery and package lost', () => {
		expect(getStepBarClass('failed_delivery', 2)).toBe('bg-[#d50029]');
		expect(getStepLabel('failed_delivery', 'In transit', 2)).toBe('Delivery failed');
		expect(getStepLabelClass('failed_delivery', 2)).toContain('text-[#d50029]');

		expect(getStepBarClass('unknown', 2)).toBe('bg-[#d50029]');
		expect(getStepLabel('unknown', 'In transit', 2)).toBe('Package lost');

		expect(getStepBarClass('stuck_in_customs', 2)).toBe('bg-[#d50029]');
		expect(getStepLabel('stuck_in_customs', 'In transit', 2)).toBe('Stuck in customs');
		expect(getStepLabelClass('stuck_in_customs', 2)).toContain('text-[#d50029]');
	});

	it('shows capacity shortage on step 3 and stacks under an existing problem status', () => {
		expect(getStepBarClass('in_transit', 2, true)).toBe('bg-[#d50029]');
		expect(getStepLabel('in_transit', 'In transit', 2, true)).toBe('Capacity shortage');
		expect(getStepLabelClass('in_transit', 2, true)).toContain('text-[#d50029]');
		expect(hasExtraShortageLabel('in_transit', 2, true)).toBe(false);

		expect(getStepBarClass('booked', 2, true)).toBe('bg-[#d50029]');
		expect(getStepLabel('booked', 'In transit', 2, true)).toBe('Capacity shortage');

		expect(getStepBarClass('failed_delivery', 2, true)).toBe('bg-[#d50029]');
		expect(getStepLabel('failed_delivery', 'In transit', 2, true)).toBe('Delivery failed');
		expect(hasExtraShortageLabel('failed_delivery', 2, true)).toBe(true);

		expect(getStepBarClass('delivered', 2, true)).toBe('bg-[#16A34A]');
		expect(getStepLabel('delivered', 'In transit', 2, true)).toBe('In transit');
		expect(hasExtraShortageLabel('delivered', 2, true)).toBe(false);
	});

	it('uses yellow for completed steps and gray for remaining steps', () => {
		expect(getStepBarClass('picked_up', 0)).toBe('bg-[#FFCC00]');
		expect(getStepBarClass('picked_up', 1)).toBe('bg-[#FFCC00]');
		expect(getStepBarClass('picked_up', 2)).toBe('bg-gray-200');
		expect(getStepBarClass('picked_up', 3)).toBe('bg-gray-200');
	});

	it('formats leg names with > and capitalizes event names', () => {
		expect(formatLabel('hk_to_warehouse')).toBe('HK > Warehouse');
		expect(formatLabel('warehouse_to_printing')).toBe('Warehouse > Printing');
		expect(formatLabel('print_to_customer')).toBe('Printing > Customer');
		expect(formatLabel('eta_updated')).toBe('ETA updated');
		expect(formatLabel('customer_not_home')).toBe('Customer not home');
	});
});
