import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { contentTypeOf, detectPhotoType, isPhotoFileName, MAX_PHOTO_BYTES, newPhotoFileName } from '../lib/photos.js';
import type { Customer } from '../types/index.js';

// The folder with the customer photos. In Docker this is /data/uploads, on the webshop-data volume.
export function getUploadsDir(): string {
  return resolve(process.env.UPLOADS_DIR || './uploads');
}

export interface SavedPhoto {
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

export class PhotoService {
  // US-WS-05: saves a photo the customer chose for an order line. It is not on an order yet:
  // the customer can still replace or remove it until the order is confirmed.
  async savePhoto(bytes: Buffer, customer: Customer): Promise<SavedPhoto> {
    if (bytes.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Choose a photo to upload');
    }
    if (bytes.length > MAX_PHOTO_BYTES) {
      throw new AppError(413, 'PHOTO_TOO_LARGE', 'A photo can be at most 10 MB');
    }
    const type = detectPhotoType(bytes);
    if (!type) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Upload a JPEG or PNG photo');
    }

    const fileName = newPhotoFileName(type);
    const directory = getUploadsDir();
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, fileName), bytes);
    await prisma.photoUpload.create({
      data: { fileName, userId: customer.id, contentType: type.contentType, sizeBytes: bytes.length },
    });
    return { fileName, contentType: type.contentType, sizeBytes: bytes.length };
  }

  // GET /api/uploads/{file_name}: the photo itself, or null when there is no such photo
  async readPhoto(fileName: string): Promise<{ bytes: Buffer; contentType: string } | null> {
    if (!isPhotoFileName(fileName)) {
      return null;
    }
    try {
      const bytes = await readFile(join(getUploadsDir(), fileName));
      return { bytes, contentType: contentTypeOf(fileName) };
    } catch {
      return null;
    }
  }

  // The photo names in an order that this customer did not upload (or that do not exist).
  // A customer can only put their own photos on an order.
  async notOwnedBy(fileNames: string[], customer: Customer): Promise<Set<string>> {
    const unique = [...new Set(fileNames)];
    if (unique.length === 0) return new Set();
    const own = await prisma.photoUpload.findMany({
      where: { fileName: { in: unique }, userId: customer.id },
      select: { fileName: true },
    });
    const ownNames = new Set(own.map((photo) => photo.fileName));
    return new Set(unique.filter((name) => !ownNames.has(name)));
  }
}

export const photoService = new PhotoService();
