import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanText, contentTypeOf, detectPhotoType, isPhotoFileName, newPhotoFileName, photoUrl } from '../src/lib/photos.js';

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('detectPhotoType (US-WS-05)', () => {
  it('recognises JPEG and PNG from the bytes of the file', () => {
    expect(detectPhotoType(JPEG)).toEqual({ extension: 'jpg', contentType: 'image/jpeg' });
    expect(detectPhotoType(PNG)).toEqual({ extension: 'png', contentType: 'image/png' });
  });

  it('refuses anything else, even when it claims to be a photo', () => {
    expect(detectPhotoType(new TextEncoder().encode('GIF89a'))).toBeNull();
    expect(detectPhotoType(new TextEncoder().encode('<script>alert(1)</script>'))).toBeNull();
    expect(detectPhotoType(new Uint8Array())).toBeNull();
  });
});

describe('photo file names', () => {
  it('gives every photo a random name with the right extension', () => {
    const name = newPhotoFileName({ extension: 'png', contentType: 'image/png' });
    expect(isPhotoFileName(name)).toBe(true);
    expect(name.endsWith('.png')).toBe(true);
    expect(newPhotoFileName({ extension: 'jpg', contentType: 'image/jpeg' })).not.toBe(newPhotoFileName({ extension: 'jpg', contentType: 'image/jpeg' }));
  });

  it('only accepts names it hands out itself, so a name can never leave the uploads folder', () => {
    expect(isPhotoFileName('3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e.jpg')).toBe(true);
    for (const name of ['../../etc/passwd', 'photo.jpg', '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e.gif', '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e.jpg/..', '']) {
      expect(isPhotoFileName(name)).toBe(false);
    }
  });

  it('serves a .png as image/png and a .jpg as image/jpeg', () => {
    expect(contentTypeOf('a.png')).toBe('image/png');
    expect(contentTypeOf('a.jpg')).toBe('image/jpeg');
  });
});

describe('photoUrl (US-WS-14, contracts.md 5.6)', () => {
  it('points printing to the web shop uploads endpoint', () => {
    vi.stubEnv('PHOTO_BASE_URL', 'http://webshop:3001/api/uploads/');
    expect(photoUrl('a.jpg')).toBe('http://webshop:3001/api/uploads/a.jpg');
  });

  it('is null for a line without photo', () => {
    expect(photoUrl(null)).toBeNull();
  });
});

describe('cleanText', () => {
  it('trims the text and treats a blank text as no text', () => {
    expect(cleanText('  Happy birthday Mia! ')).toBe('Happy birthday Mia!');
    expect(cleanText('   ')).toBeNull();
    expect(cleanText(undefined)).toBeNull();
  });
});
