import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { AppError } from '../lib/errors.js';
import { contentTypeOf, detectPhotoType, isPhotoFileName, MAX_PHOTO_BYTES, newPhotoFileName } from '../lib/photos.js';

// The folder with the product photos. In Docker this is /data/uploads, on the hongkong-data volume.
export function getUploadsDir(): string {
  return resolve(process.env.UPLOADS_DIR || './data/uploads');
}

export interface SavedPhoto {
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

// Saves and reads the product photos of the catalog page, like the web shop's PhotoService does for customer photos.
// Hong Kong has no login (SYS-02), so there is no owner per photo.
export class PhotoService {
  async savePhoto(bytes: Buffer): Promise<SavedPhoto> {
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
}

export const photoService = new PhotoService();
