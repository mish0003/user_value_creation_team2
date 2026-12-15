import { GATEWAY_URL } from '#lib/api.js';

// Product photos for "New product" in the catalog. Built like the web shop's customer photos
// (frontend/webshop/src/lib/webshop/photos.ts): the browser checks the file, sends it to the Hong Kong service
// (POST /hongkong/api/uploads through the API gateway) and shows it from there. No login: Hong Kong has none (SYS-02).

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const PHOTO_TYPES = ['image/jpeg', 'image/png'];

export type UploadOutcome = { ok: true; fileName: string } | { ok: false; message: string };

// Checks a chosen file before it is sent; the Hong Kong service checks the file itself again
export function checkPhotoFile(file: { type: string; size: number }): string | null {
	if (!PHOTO_TYPES.includes(file.type)) return 'Choose a JPEG or PNG photo.';
	if (file.size > MAX_PHOTO_BYTES) return 'A photo can be at most 10 MB.';
	return null;
}

// The names the Hong Kong service hands out: a random UUID with .jpg or .png
export function isPhotoFileName(name: unknown): name is string {
	return typeof name === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$/.test(name);
}

// Where the browser shows a photo: the Hong Kong uploads endpoint, through the API gateway
export function photoSrc(fileName: string): string {
	return `${GATEWAY_URL}/hongkong/api/uploads/${encodeURIComponent(fileName)}`;
}

// Uploads a photo. The file itself is the request body, with its own Content-Type.
export async function uploadPhoto(file: Blob, request: typeof fetch = fetch): Promise<UploadOutcome> {
	const problem = checkPhotoFile(file);
	if (problem) return { ok: false, message: problem };

	let response: Response;
	try {
		response = await request(`${GATEWAY_URL}/hongkong/api/uploads`, {
			method: 'POST',
			headers: { 'Content-Type': file.type },
			body: file
		});
	} catch {
		return { ok: false, message: 'The photo could not be uploaded. Is the Hong Kong service running?' };
	}
	const body = await response.json().catch(() => null);
	if (!response.ok) {
		return { ok: false, message: body?.error?.message ?? `The Hong Kong service answered ${response.status}.` };
	}
	return { ok: true, fileName: body.data.file_name };
}
