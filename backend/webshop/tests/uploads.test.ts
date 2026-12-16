import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The real photo service and a real temporary folder; only the database and the login are fake.
// vitest.config.ts sets JWT_SECRET=test-secret.
const { db, findCustomerBySession } = vi.hoisted(() => ({
  db: { photoUpload: { create: vi.fn(), findMany: vi.fn() } },
  findCustomerBySession: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/AuthService.js', () => ({ authService: { findCustomerBySession } }));
import { signToken } from '../src/lib/token.js';
import { PhotoService } from '../src/services/PhotoService.js';
import { app } from '../src/app.js';

const fiona = { id: 1, email: 'fiona@example.com', firstName: 'Fiona', lastName: 'de Vries', accountType: 'personal', companyName: null };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

let directory: string;
let server: Server;
let baseUrl: string;
const token = signToken(1, 'personal', 'fiona-session').token;

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'webshop-uploads-'));
  process.env.UPLOADS_DIR = directory;
  process.env.PHOTO_BASE_URL = 'http://webshop:3001/api/uploads';
  server = app.listen(0);
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  rmSync(directory, { recursive: true, force: true });
  delete process.env.UPLOADS_DIR;
  delete process.env.PHOTO_BASE_URL;
});

beforeEach(() => {
  vi.resetAllMocks();
  findCustomerBySession.mockImplementation((session: string) => Promise.resolve(session === 'fiona-session' ? fiona : null));
  db.photoUpload.create.mockResolvedValue({});
});

function upload(body: Buffer, contentType = 'image/jpeg', withToken = true) {
  return fetch(`${baseUrl}/api/uploads`, {
    method: 'POST',
    headers: { 'Content-Type': contentType, ...(withToken ? { Authorization: `Bearer ${token}` } : {}) },
    body,
  });
}

describe('POST /api/uploads (US-WS-05)', () => {
  it('saves a JPEG under a new random name for the logged-in customer', async () => {
    const response = await upload(JPEG);
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.meta.message_type).toBe('photo_uploaded');
    expect(body.data).toMatchObject({ content_type: 'image/jpeg', size_bytes: JPEG.length });
    expect(body.data.file_name).toMatch(/^[0-9a-f-]{36}\.jpg$/);
    expect(body.data.photo_url).toBe(`http://webshop:3001/api/uploads/${body.data.file_name}`);
    expect(readFileSync(join(directory, body.data.file_name))).toEqual(JPEG);
    expect(db.photoUpload.create).toHaveBeenCalledWith({
      data: { fileName: body.data.file_name, userId: 1, contentType: 'image/jpeg', sizeBytes: JPEG.length },
    });
  });

  it('saves a PNG as .png', async () => {
    const body = await (await upload(PNG, 'image/png')).json();
    expect(body.data.file_name.endsWith('.png')).toBe(true);
  });

  it('refuses a file that is not a JPEG or PNG, whatever it claims to be', async () => {
    const response = await upload(Buffer.from('<svg onload="alert(1)"/>'), 'image/jpeg');
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe('Upload a JPEG or PNG photo');
    expect(db.photoUpload.create).not.toHaveBeenCalled();
  });

  it('refuses an empty upload', async () => {
    const response = await upload(Buffer.alloc(0));
    expect(response.status).toBe(400);
  });

  it('refuses a photo above 10 MB with 413', async () => {
    const response = await upload(Buffer.concat([JPEG, Buffer.alloc(10 * 1024 * 1024)]));
    expect(response.status).toBe(413);
    expect((await response.json()).error).toMatchObject({ code: 'PHOTO_TOO_LARGE', message: 'A photo can be at most 10 MB' });
  });

  it('needs a login', async () => {
    const response = await upload(JPEG, 'image/jpeg', false);
    expect(response.status).toBe(401);
    expect(db.photoUpload.create).not.toHaveBeenCalled();
  });
});

describe('GET /api/uploads/{file_name} (contracts.md 5.6)', () => {
  it('returns the photo itself with its image type, without a login (printing calls this)', async () => {
    const { data } = await (await upload(PNG, 'image/png')).json();

    const response = await fetch(`${baseUrl}/api/uploads/${data.file_name}`);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PNG);
  });

  it('answers 404 NOT_FOUND for an unknown photo and for a name that tries to leave the folder', async () => {
    for (const name of ['3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e.jpg', '..%2F..%2Fpackage.json', 'package.json']) {
      const response = await fetch(`${baseUrl}/api/uploads/${name}`);
      expect(response.status).toBe(404);
      expect((await response.json()).error.code).toBe('NOT_FOUND');
    }
  });
});

describe('PhotoService.notOwnedBy (US-WS-05)', () => {
  it('returns the photos that are not this customer\'s', async () => {
    db.photoUpload.findMany.mockResolvedValue([{ fileName: 'mine.jpg' }]);

    const result = await new PhotoService().notOwnedBy(['mine.jpg', 'theirs.jpg', 'mine.jpg'], fiona);

    expect(result).toEqual(new Set(['theirs.jpg']));
    expect(db.photoUpload.findMany).toHaveBeenCalledWith({
      where: { fileName: { in: ['mine.jpg', 'theirs.jpg'] }, userId: 1 },
      select: { fileName: true },
    });
  });

  it('asks nothing when the order has no photos', async () => {
    expect(await new PhotoService().notOwnedBy([], fiona)).toEqual(new Set());
    expect(db.photoUpload.findMany).not.toHaveBeenCalled();
  });
});
