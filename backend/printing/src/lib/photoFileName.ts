// US-PR-10: the photo file name is the last part of the photo URL,
// e.g. http://webshop:3001/api/uploads/5bbb8629-….jpg -> 5bbb8629-….jpg
// We store it on its own, so a mixed-up order can be traced back to the exact file.
export function toPhotoFileName(photoUrl: string | null): string | null {
  if (!photoUrl) {
    return null; // the customer added no photo
  }
  const fileName = photoUrl.split('/').pop();
  return fileName ? fileName : null; // a URL that ends with "/" has no file name
}
