import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from '../src/app.js';
import { detectPhotoType, isPhotoFileName, MAX_PHOTO_BYTES } from '../src/lib/photos.js';

// Product photos for the catalog page: POST /api/uploads and GET /api/uploads/{file_name}, with real files in a
// temporary folder (UPLOADS_DIR), so the test also proves that the saved photo comes back unchanged.

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 5, 6, 7]);

let server: Server;
let baseUrl: string;
let uploadsDir: string;

beforeAll(async () => {
  uploadsDir = await mkdtemp(join(tmpdir(), 'hongkong-uploads-'));
  process.env.UPLOADS_DIR = uploadsDir;
  server = app.listen(0);
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.close();
  delete process.env.UPLOADS_DIR;
  await rm(uploadsDir, { recursive: true, force: true });
});

function upload(body: Buffer, contentType = 'image/png') {
  return fetch(`${baseUrl}/api/uploads`, { method: 'POST', headers: { 'Content-Type': contentType }, body });
}

describe('product photos', () => {
  it('saves a PNG under a new random name and gives it back unchanged', async () => {
    const response = await upload(PNG);
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.meta.message_type).toBe('photo_uploaded');
    expect(body.data).toMatchObject({ content_type: 'image/png', size_bytes: PNG.length });
    expect(isPhotoFileName(body.data.file_name)).toBe(true);

    const photo = await fetch(`${baseUrl}/api/uploads/${body.data.file_name}`);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await photo.arrayBuffer())).toEqual(PNG);
  });

  it('reads the type from the file itself, not from the Content-Type', async () => {
    const response = await upload(JPEG, 'image/png');
    expect(response.status).toBe(201);
    expect((await response.json()).data.file_name).toMatch(/\.jpg$/);
  });

  it('refuses a file that is not a JPEG or PNG, and an empty upload', async () => {
    const text = await upload(Buffer.from('not a photo'), 'text/plain');
    expect(text.status).toBe(400);
    expect((await text.json()).error).toMatchObject({ code: 'VALIDATION_ERROR', message: 'Upload a JPEG or PNG photo' });

    const empty = await upload(Buffer.alloc(0));
    expect(empty.status).toBe(400);
    expect((await empty.json()).error.message).toBe('Choose a photo to upload');
  });

  it('refuses a photo above 10 MB with 413 PHOTO_TOO_LARGE', async () => {
    const tooLarge = Buffer.concat([PNG, Buffer.alloc(MAX_PHOTO_BYTES)]);
    const response = await upload(tooLarge);
    expect(response.status).toBe(413);
    expect((await response.json()).error.code).toBe('PHOTO_TOO_LARGE');
  });

  it('answers 404 for an unknown name, and for a name that tries to leave the uploads folder', async () => {
    const unknown = await fetch(`${baseUrl}/api/uploads/00000000-0000-0000-0000-000000000000.png`);
    expect(unknown.status).toBe(404);
    const outside = await fetch(`${baseUrl}/api/uploads/..%2F..%2Fpackage.json`);
    expect(outside.status).toBe(404);
  });
});

describe('photo rules', () => {
  it('knows JPEG and PNG by their first bytes', () => {
    expect(detectPhotoType(JPEG)?.contentType).toBe('image/jpeg');
    expect(detectPhotoType(PNG)?.contentType).toBe('image/png');
    expect(detectPhotoType(Buffer.from('GIF89a'))).toBeNull();
  });

  it('only accepts names it hands out itself', () => {
    expect(isPhotoFileName('3f2b6c1e-8a4d-4c7e-9b1a-2d3e4f5a6b7c.png')).toBe(true);
    expect(isPhotoFileName('../secret.png')).toBe(false);
    expect(isPhotoFileName('photo.gif')).toBe(false);
  });
});
