import QRCode from 'qrcode';
import type { PrintJob } from './printJobs';

// #280: the job ticket goes with the product to the packing table.
// The QR code holds only the print number: a hand scanner "types" it into the search box of the queue.
export function ticketQrText(printJob: PrintJob): string {
	return printJob.print_number;
}

// Makes the QR code as a picture (a PNG "data" address) that an <img> can show and the printer can print.
// margin 1 keeps a small white edge, which a scanner needs to find the code.
export function makeQrCode(text: string): Promise<string> {
	return QRCode.toDataURL(text, { margin: 1, width: 240 });
}

