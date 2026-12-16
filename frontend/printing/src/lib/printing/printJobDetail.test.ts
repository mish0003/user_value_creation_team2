import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	loadPhoto,
	photoFileName,
	releasePhoto,
	PRINT_CHECKLIST,
	isChecklistDone,
	photoQualityBadge,
	type PrintJobDetail
} from './printJobDetail';

// US-PR-04: open a print job and view the photo and text
const printJob = { print_number: 'PRN-000001' } as PrintJobDetail;

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('loadPhoto', () => {
	it('gives a local link to the photo, for showing and downloading it', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Blob([new Uint8Array([1, 2])], { type: 'image/jpeg' }))));
		vi.stubGlobal('URL', { createObjectURL: () => 'blob:photo-1' });

		const photo = await loadPhoto(1);

		expect(photo).toEqual({ ok: true, url: 'blob:photo-1', contentType: 'image/jpeg' });
	});

	it('gives the message from printing when the photo is not available yet', async () => {
		const answer = { error: { code: 'PHOTO_NOT_AVAILABLE', message: 'The photo is not available: the web shop answered 404' } };
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(answer), { status: 502 })));

		const photo = await loadPhoto(1);

		expect(photo).toEqual({ ok: false, message: 'The photo is not available: the web shop answered 404' });
	});

	it('gives a message instead of crashing when printing cannot be reached', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));

		const photo = await loadPhoto(1);

		expect(photo.ok).toBe(false);
	});
});

describe('photoFileName', () => {
	it('names the download after the print number and the image type', () => {
		expect(photoFileName(printJob, 'image/jpeg')).toBe('PRN-000001-photo.jpg');
		expect(photoFileName(printJob, 'image/png')).toBe('PRN-000001-photo.png');
	});
});

// Review of #236 (Mikolay): free the photo memory when the page closes
describe('releasePhoto', () => {
	it('releases the local link of a loaded photo', () => {
		const revokeObjectURL = vi.fn();
		vi.stubGlobal('URL', { revokeObjectURL });

		releasePhoto({ ok: true, url: 'blob:photo-1', contentType: 'image/jpeg' });

		expect(revokeObjectURL).toHaveBeenCalledWith('blob:photo-1');
	});

	it('does nothing when there is no loaded photo', () => {
		const revokeObjectURL = vi.fn();
		vi.stubGlobal('URL', { revokeObjectURL });

		releasePhoto(null);
		releasePhoto({ ok: false, message: 'not available' });

		expect(revokeObjectURL).not.toHaveBeenCalled();
	});
});

describe('the checklist before Printed (#280)', () => {
	it('is done only when every point is ticked', () => {
		expect(isChecklistDone([...PRINT_CHECKLIST])).toBe(true);
		expect(isChecklistDone(PRINT_CHECKLIST.slice(1))).toBe(false); // one point missing
		expect(isChecklistDone([])).toBe(false);
	});
});

describe('the photo quality badge (#280)', () => {
	it('says a big enough photo is good for print, with its size', () => {
		expect(photoQualityBadge(1920, 1080)).toEqual({ label: 'Good for print · 1920 × 1080 px', tone: 'done', icon: 'check' });
	});

	it('warns when the short side is below 600 px', () => {
		expect(photoQualityBadge(800, 599)).toEqual({ label: 'Low resolution · 800 × 599 px', tone: 'attention', icon: 'warning' });
	});

	it('does not warn at exactly 600 px', () => {
		expect(photoQualityBadge(600, 600).tone).toBe('done');
	});
});
