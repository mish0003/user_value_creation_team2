import { randomUUID } from 'node:crypto';
import { getPhotoBaseUrl } from './partners.js';

// Business rules for the personalisation of an order line (US-WS-05, US-WS-14).

// A photo is a JPEG or PNG of at most 10 MB. The type is read from the file itself, not from its name.
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

// The text printed on a product
export const MAX_TEXT_LENGTH = 200;

export type PhotoType = { extension: 'jpg' | 'png'; contentType: 'image/jpeg' | 'image/png' };

// JPEG files start with FF D8 FF, PNG files with 89 50 4E 47 0D 0A 1A 0A
export function detectPhotoType(bytes: Uint8Array): PhotoType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { extension: 'jpg', contentType: 'image/jpeg' };
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= png.length && png.every((byte, i) => bytes[i] === byte)) {
    return { extension: 'png', contentType: 'image/png' };
  }
  return null;
}

// Every photo gets a random name, so names cannot be guessed and never clash
export function newPhotoFileName(type: PhotoType): string {
  return `${randomUUID()}.${type.extension}`;
}

// Only names we hand out ourselves are accepted, so a file name can never point outside the uploads folder
export function isPhotoFileName(name: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$/.test(name);
}

export function contentTypeOf(fileName: string): string {
  return fileName.endsWith('.png') ? 'image/png' : 'image/jpeg';
}

// The photo_url in a print job (contracts.md, section 5.2): where printing downloads the photo
export function photoUrl(fileName: string | null): string | null {
  return fileName ? `${getPhotoBaseUrl()}/${fileName}` : null;
}

// An empty or blank text means "no text"
export function cleanText(text: string | null | undefined): string | null {
  const trimmed = (text ?? '').trim();
  return trimmed === '' ? null : trimmed;
}
