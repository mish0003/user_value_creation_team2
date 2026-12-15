import { describe, expect, it, vi } from 'vitest';
import { checkPhotoFile, isPhotoFileName, photoSrc, uploadPhoto } from './photos.js';

const NAME = '3f2b6c1e-8a4d-4c7e-9b1a-2d3e4f5a6b7c.png';

function answer(status: number, body: unknown) {
	return vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

describe('choosing a photo', () => {
	it('accepts a JPEG or PNG of at most 10 MB', () => {
		expect(checkPhotoFile({ type: 'image/png', size: 1000 })).toBeNull();
		expect(checkPhotoFile({ type: 'image/jpeg', size: 10 * 1024 * 1024 })).toBeNull();
		expect(checkPhotoFile({ type: 'image/gif', size: 1000 })).toBe('Choose a JPEG or PNG photo.');
		expect(checkPhotoFile({ type: 'image/png', size: 10 * 1024 * 1024 + 1 })).toBe('A photo can be at most 10 MB.');
	});

	it('knows the names the Hong Kong service hands out', () => {
		expect(isPhotoFileName(NAME)).toBe(true);
		expect(isPhotoFileName('../secret.png')).toBe(false);
		expect(isPhotoFileName(null)).toBe(false);
	});

	it('shows a photo from the Hong Kong service through the gateway', () => {
		expect(photoSrc(NAME)).toMatch(new RegExp(`/hongkong/api/uploads/${NAME}$`));
	});
});

describe('uploadPhoto', () => {
	it('sends the file itself with its type and returns the new name', async () => {
		const request = answer(201, { data: { file_name: NAME } });
		const file = new Blob(['png'], { type: 'image/png' });

		expect(await uploadPhoto(file, request)).toEqual({ ok: true, fileName: NAME });
		const [url, init] = request.mock.calls[0];
		expect(url).toMatch(/\/hongkong\/api\/uploads$/);
		expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'image/png' }, body: file });
	});

	it('does not send a file of the wrong type', async () => {
		const request = vi.fn();
		const outcome = await uploadPhoto(new Blob(['gif'], { type: 'image/gif' }), request);
		expect(outcome).toEqual({ ok: false, message: 'Choose a JPEG or PNG photo.' });
		expect(request).not.toHaveBeenCalled();
	});

	it('shows the message of the Hong Kong service, or a clear one when it cannot be reached', async () => {
		const refused = answer(400, { error: { code: 'VALIDATION_ERROR', message: 'Upload a JPEG or PNG photo' } });
		expect(await uploadPhoto(new Blob(['x'], { type: 'image/png' }), refused)).toEqual({
			ok: false,
			message: 'Upload a JPEG or PNG photo'
		});

		const down = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
		expect(await uploadPhoto(new Blob(['x'], { type: 'image/png' }), down)).toEqual({
			ok: false,
			message: 'The photo could not be uploaded. Is the Hong Kong service running?'
		});
	});
});
