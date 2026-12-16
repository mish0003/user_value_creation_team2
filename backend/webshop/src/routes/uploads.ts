import express, { Router, type RequestHandler } from 'express';
import { photoService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { currentCustomer, requireLogin } from '../middleware/auth.js';
import { createMeta } from '../lib/messages.js';
import { AppError } from '../lib/errors.js';
import { MAX_PHOTO_BYTES, photoUrl } from '../lib/photos.js';

export const uploadsRouter = Router();

// The photo is sent as the request body itself (Content-Type image/jpeg or image/png), so no extra package is needed.
// A body above 10 MB becomes 413 PHOTO_TOO_LARGE in the contract error format.
const readPhotoBody: RequestHandler = (req, res, next) => {
  express.raw({ type: () => true, limit: MAX_PHOTO_BYTES })(req, res, (error?: unknown) => {
    if ((error as { type?: string } | undefined)?.type === 'entity.too.large') {
      next(new AppError(413, 'PHOTO_TOO_LARGE', 'A photo can be at most 10 MB'));
      return;
    }
    next(error);
  });
};

// POST /api/uploads – upload a photo for an order line (US-WS-05). Only for logged-in customers.
// 201: data.file_name is the name to send as photo_file in the order line.
uploadsRouter.post('/', requireLogin, readPhotoBody, asyncHandler(async (req, res) => {
  const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const photo = await photoService.savePhoto(bytes, currentCustomer(res));
  res.status(201).json({
    meta: createMeta('photo_uploaded'),
    data: { file_name: photo.fileName, content_type: photo.contentType, size_bytes: photo.sizeBytes, photo_url: photoUrl(photo.fileName) },
  });
}));

// GET /api/uploads/{file_name} – the customer photo itself (contracts.md, section 5.6).
// Printing calls this with the photo_url of a print job; the web shop page shows the photo with it too.
// The answer is the image, not a JSON envelope. Unknown file: 404 NOT_FOUND.
uploadsRouter.get('/:fileName', asyncHandler(async (req, res) => {
  const photo = await photoService.readPhoto(String(req.params.fileName));
  if (!photo) {
    throw new AppError(404, 'NOT_FOUND', 'Photo not found');
  }
  res.type(photo.contentType).set('Cache-Control', 'private, max-age=86400').send(photo.bytes);
}));
