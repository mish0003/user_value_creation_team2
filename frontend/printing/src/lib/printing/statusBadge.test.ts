import { describe, it, expect } from 'vitest';
import { statusBadge, reprintBadge } from './statusBadge';

// #280: every status is a badge with a label, a tone and an icon; colour only for problems
describe('statusBadge', () => {
	it('uses the label from the status table', () => {
		expect(statusBadge('ready_to_print', 'Ready to print').label).toBe('Ready to print');
	});

	it('gives every normal status a calm tone and its own icon', () => {
		expect(statusBadge('waiting_for_blanks')).toMatchObject({ tone: 'neutral', icon: 'waiting' });
		expect(statusBadge('ready_to_print')).toMatchObject({ tone: 'neutral', icon: 'ready' });
		expect(statusBadge('started')).toMatchObject({ tone: 'neutral', icon: 'in-progress' });
		expect(statusBadge('printed')).toMatchObject({ tone: 'done', icon: 'check' });
	});

	it('shows a machine breakdown as a problem: red with a warning icon', () => {
		expect(statusBadge('machine_breakdown', 'Machine breakdown')).toEqual({
			label: 'Machine breakdown',
			tone: 'danger',
			icon: 'warning'
		});
	});

	it('makes the code readable when there is no label', () => {
		expect(statusBadge('ready_to_print').label).toBe('ready to print');
	});

	it('still shows an unknown status, calm and with a simple dot', () => {
		expect(statusBadge('on_hold')).toEqual({ label: 'on hold', tone: 'neutral', icon: 'dot' });
	});
});

describe('reprintBadge', () => {
	it('says Reprint for the first reprint and Reprint #2 from the second one', () => {
		expect(reprintBadge(1)).toEqual({ label: 'Reprint', tone: 'attention', icon: 'reprint' });
		expect(reprintBadge(2).label).toBe('Reprint #2');
	});
});
