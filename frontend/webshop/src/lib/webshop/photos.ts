import { GATEWAY_URL } from '#lib/api.js';
import { authHeader, type LoginReason } from './auth';
import { PHOTO_NOT_UPLOADED } from './messages';

// Customer photos for order lines (US-WS-05)

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const PHOTO_TYPES = ['image/jpeg', 'image/png'];

export type UploadOutcome =
	| { ok: true; fileName: string }
	| { ok: false; message: string; loginRequired?: LoginReason };

// Checks a chosen file before it is sent; the web shop checks the file itself again
export function checkPhotoFile(file: { type: string; size: number }): string | null {
	if (!PHOTO_TYPES.includes(file.type)) return 'Choose a JPEG or PNG photo.';
	if (file.size > MAX_PHOTO_BYTES) return 'A photo can be at most 10 MB.';
	return null;
}

// Where the browser shows a photo: the web shop's uploads endpoint, through the API gateway
export function photoSrc(fileName: string): string {
	return `${GATEWAY_URL}/webshop/api/uploads/${encodeURIComponent(fileName)}`;
}

// Uploads a photo. The file itself is the request body, with its own Content-Type.
export async function uploadPhoto(file: File, token: string | null, request: typeof fetch = fetch): Promise<UploadOutcome> {
	const problem = checkPhotoFile(file);
	if (problem) return { ok: false, message: problem };

	let response: Response;
	try {
		response = await request(`${GATEWAY_URL}/webshop/api/uploads`, {
			method: 'POST',
			headers: { 'Content-Type': file.type, ...authHeader(token) },
			body: file
		});
	} catch {
		return { ok: false, message: PHOTO_NOT_UPLOADED };
	}
	const body = await response.json().catch(() => null);
	if (response.status === 401) {
		return {
			ok: false,
			message: body?.error?.message ?? 'Please log in to continue.',
			loginRequired: body?.error?.code === 'TOKEN_EXPIRED' ? 'expired' : 'login'
		};
	}
	if (!response.ok) {
		// Below 500 the photo itself is the problem, and the web shop says what is wrong with it
		const reason = response.status < 500 ? body?.error?.message : null;
		return { ok: false, message: reason ?? PHOTO_NOT_UPLOADED };
	}
	return { ok: true, fileName: body.data.file_name };
}
