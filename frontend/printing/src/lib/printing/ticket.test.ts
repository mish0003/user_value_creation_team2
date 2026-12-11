import { describe, it, expect } from 'vitest';
import { ticketQrText, makeQrCode } from './ticket';
import type { PrintJob } from './printJobs';

// #280: the A6 job ticket with a QR code
const printJob = { print_number: 'PRN-000073' } as PrintJob;

describe('the job ticket (#280)', () => {
	it('puts only the print number in the QR code, so a scanner can type it into the search box', () => {
		expect(ticketQrText(printJob)).toBe('PRN-000073');
	});

	it('makes the QR code as a picture the page can show and print', async () => {
		const picture = await makeQrCode('PRN-000073');

		expect(picture.startsWith('data:image/png;base64,')).toBe(true);
	});
});
