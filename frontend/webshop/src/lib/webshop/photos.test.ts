import { describe, expect, it, vi } from 'vitest';
import { checkPhotoFile, photoSrc, uploadPhoto } from './photos';

function answer(status: number, body: unknown) {
	return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'mia.jpg', { type: 'image/jpeg' });

describe('checkPhotoFile (US-WS-05)', () => {
	it('accepts a JPEG or PNG up to 10 MB', () => {
		expect(checkPhotoFile({ type: 'image/jpeg', size: 1000 })).toBeNull();
		expect(checkPhotoFile({ type: 'image/png', size: 10 * 1024 * 1024 })).toBeNull();
	});

	it('refuses other types and larger files', () => {
		expect(checkPhotoFile({ type: 'image/gif', size: 1000 })).toBe('Choose a JPEG or PNG photo.');
		expect(checkPhotoFile({ type: 'image/jpeg', size: 10 * 1024 * 1024 + 1 })).toBe('A photo can be at most 10 MB.');
	});
});

describe('uploadPhoto (US-WS-05)', () => {
	it('sends the file itself with its type and the login token, and returns the new name', async () => {
		const request = vi.fn().mockReturnValue(answer(201, { data: { file_name: 'abc.jpg' } }));

		expect(await uploadPhoto(photo, 't1', request)).toEqual({ ok: true, fileName: 'abc.jpg' });

		const [url, init] = request.mock.calls[0];
		expect(url).toMatch(/\/webshop\/api\/uploads$/);
		expect(init.method).toBe('POST');
		expect(init.headers).toEqual({ 'Content-Type': 'image/jpeg', Authorization: 'Bearer t1' });
		expect(init.body).toBe(photo);
	});

	it('does not send a file of the wrong type', async () => {
		const request = vi.fn();
		const gif = new File(['GIF89a'], 'x.gif', { type: 'image/gif' });
		expect(await uploadPhoto(gif, 't1', request)).toEqual({ ok: false, message: 'Choose a JPEG or PNG photo.' });
		expect(request).not.toHaveBeenCalled();
	});

	it('shows the message of the web shop when the upload is refused', async () => {
		const request = vi.fn().mockReturnValue(answer(400, { error: { code: 'VALIDATION_ERROR', message: 'Upload a JPEG or PNG photo' } }));
		expect(await uploadPhoto(photo, 't1', request)).toEqual({ ok: false, message: 'Upload a JPEG or PNG photo' });
	});

	it('asks to log in again when the login has ended', async () => {
		const request = vi.fn().mockReturnValue(answer(401, { error: { code: 'TOKEN_EXPIRED', message: 'Your session has ended. Please log in again.' } }));
		expect(await uploadPhoto(photo, 't1', request)).toMatchObject({ ok: false, loginRequired: 'expired' });
	});
});

describe('photoSrc', () => {
	it('shows a photo through the gateway', () => {
		expect(photoSrc('abc.jpg')).toMatch(/\/webshop\/api\/uploads\/abc\.jpg$/);
	});
});
