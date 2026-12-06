import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// US-PR-04: printing downloads the photo from the web shop (contracts.md 5.6).
// Fake database; the web shop is faked by replacing fetch.
const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: { printJob: { findUnique } } }));

import { PrintJobService } from '../src/services/PrintJobService.js';

const service = new PrintJobService();
const photoUrl = 'http://webshop:3001/api/uploads/ORD-2026-000101-1.jpg';

// Replace fetch with a fake web shop that answers with the given status, type and bytes
function fakeWebShop(status: number, contentType: string, bytes: number[] = []) {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(new Uint8Array(bytes), { status, headers: { 'Content-Type': contentType } }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getPhoto', () => {
  it('downloads the photo from the photo_url of the print job', async () => {
    findUnique.mockResolvedValue({ id: 1, photoUrl });
    const fetchMock = fakeWebShop(200, 'image/jpeg', [1, 2, 3]);

    const photo = await service.getPhoto(1);

    expect(fetchMock.mock.calls[0][0]).toBe(photoUrl);
    expect(photo.contentType).toBe('image/jpeg');
    expect([...photo.bytes]).toEqual([1, 2, 3]);
  });

  it('refuses with 404 NO_PHOTO when the customer added no photo, without calling the web shop', async () => {
    findUnique.mockResolvedValue({ id: 1, photoUrl: null });
    const fetchMock = fakeWebShop(200, 'image/jpeg');

    await expect(service.getPhoto(1)).rejects.toMatchObject({ status: 404, code: 'NO_PHOTO' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives 502 PHOTO_NOT_AVAILABLE when the web shop does not have the photo', async () => {
    findUnique.mockResolvedValue({ id: 1, photoUrl });
    fakeWebShop(404, 'application/json');

    await expect(service.getPhoto(1)).rejects.toMatchObject({ status: 502, code: 'PHOTO_NOT_AVAILABLE' });
  });

  it('gives 502 when the web shop sends something that is not an image', async () => {
    findUnique.mockResolvedValue({ id: 1, photoUrl });
    fakeWebShop(200, 'text/html');

    await expect(service.getPhoto(1)).rejects.toMatchObject({ status: 502, code: 'PHOTO_NOT_AVAILABLE' });
  });

  it('gives 502 when the web shop cannot be reached', async () => {
    findUnique.mockResolvedValue({ id: 1, photoUrl });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));

    await expect(service.getPhoto(1)).rejects.toMatchObject({ status: 502, code: 'PHOTO_NOT_AVAILABLE' });
  });

  it('returns 404 NOT_FOUND for a print job that does not exist', async () => {
    findUnique.mockResolvedValue(null);

    await expect(service.getPhoto(99)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});
