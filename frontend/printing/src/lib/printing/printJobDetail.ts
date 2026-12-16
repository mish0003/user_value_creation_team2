import { api, GATEWAY_URL } from '#lib/api.js';
import type { PrintJob } from './printJobs';
import type { Badge } from './statusBadge';

// US-PR-04: one print job with everything the operator needs to print it
export type PrintJobDetail = PrintJob & {
	product_type: string;
	size: string | null;
	quantity: number;
	text: string | null; // exactly as the customer entered it; null when there is no text
};

// #280: what the operator checks before "Printed / ready to ship", so a wrong print is not shipped
export const PRINT_CHECKLIST = [
	'Right product and size',
	'Text is exactly as ordered',
	'Photo is sharp and in the right place',
	'No smudges or stains'
];

// The Printed button only works when every point of the checklist is ticked
export function isChecklistDone(tickedPoints: string[]): boolean {
	return PRINT_CHECKLIST.every((point) => tickedPoints.includes(point));
}

// #280: a photo with a short side below this many pixels looks blurry on a mug (agreed with the team: 600 px)
export const MIN_PHOTO_SIDE_PX = 600;

// The badge next to the photo: its size in pixels, amber when it is too small for a sharp print
export function photoQualityBadge(width: number, height: number): Badge {
	const size = `${width} × ${height} px`;
	if (Math.min(width, height) < MIN_PHOTO_SIDE_PX) {
		return { label: `Low resolution · ${size}`, tone: 'attention', icon: 'warning' };
	}
	return { label: `Good for print · ${size}`, tone: 'done', icon: 'check' };
}

// The photo as a local link that works for <img> and for the Download button, or a message why it is missing
export type PhotoResult = { ok: true; url: string; contentType: string } | { ok: false; message: string };

// Shown when the customer did not add a photo or text
export const NO_PHOTO_MESSAGE = 'The customer did not add a photo.';
export const NO_TEXT_MESSAGE = 'The customer did not add a text.';

export async function loadPrintJob(printJobId: number): Promise<PrintJobDetail> {
	const body = await api(`/printing/api/print-jobs/${printJobId}`);
	return body.data.print_job;
}

// Downloads the photo once. The page uses the result both to show it and for the Download button.
// We make a local "blob" link, because a download link to another address (the gateway) would only open the photo.
// It never throws, so the page can always show a message instead.
export async function loadPhoto(printJobId: number): Promise<PhotoResult> {
	let response: Response;
	try {
		response = await fetch(`${GATEWAY_URL}/printing/api/print-jobs/${printJobId}/photo`);
	} catch {
		return { ok: false, message: 'Printing could not be reached. Please try again.' };
	}

	if (!response.ok) {
		// e.g. 502 PHOTO_NOT_AVAILABLE while the web shop does not have the photo (yet)
		const body = await response.json().catch(() => null);
		return { ok: false, message: body?.error?.message ?? `${response.status} ${response.statusText}` };
	}
	const photo = await response.blob();
	return { ok: true, url: URL.createObjectURL(photo), contentType: photo.type };
}

// Review of #236: the browser keeps the photo in memory until its local link is released.
// Called when the operator leaves the page, so big photos do not pile up.
export function releasePhoto(photo: PhotoResult | null): void {
	if (photo?.ok) {
		URL.revokeObjectURL(photo.url);
	}
}

// The file name for the Download button, e.g. PRN-000001-photo.jpg
export function photoFileName(printJob: PrintJobDetail, contentType: string): string {
	const extension = contentType === 'image/png' ? 'png' : 'jpg';
	return `${printJob.print_number}-photo.${extension}`;
}
