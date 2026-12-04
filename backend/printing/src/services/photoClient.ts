// US-PR-04: printing downloads the customer photo from the web shop only when the operator opens a print job
// (contracts.md 5.6, GET /uploads/{file_name}: "Pull", so big files are not sent with every print job).

// Wait at most 5 seconds for the web shop, like for the other partners
const PHOTO_TIMEOUT_MS = 5000;

export interface Photo {
  contentType: string; // e.g. image/jpeg
  bytes: Buffer;
}

// Gets the photo from the photo_url of the print job.
// Throws an Error with a readable message when the web shop cannot be reached, has no such photo,
// or answers with something that is not an image.
export async function fetchPhoto(photoUrl: string): Promise<Photo> {
  const response = await fetch(photoUrl, { signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS) });

  if (!response.ok) {
    throw new Error(`the web shop answered ${response.status}`);
  }

  // Only pass on images, so the page never shows something else as the customer photo
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.startsWith('image/')) {
    throw new Error('the web shop did not send an image');
  }

  return { contentType, bytes: Buffer.from(await response.arrayBuffer()) };
}
