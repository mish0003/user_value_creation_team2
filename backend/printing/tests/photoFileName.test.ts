import { describe, it, expect } from 'vitest';
import { toPhotoFileName } from '../src/lib/photoFileName.js';

// US-PR-10: which photo file was used for a print job
describe('toPhotoFileName', () => {
  it('takes the last part of the photo URL', () => {
    expect(toPhotoFileName('http://webshop:3001/api/uploads/5bbb8629-1c2d-4e5f-8a9b-0c1d2e3f4a5b.jpg'))
      .toBe('5bbb8629-1c2d-4e5f-8a9b-0c1d2e3f4a5b.jpg');
  });

  it('gives null when there is no photo', () => {
    expect(toPhotoFileName(null)).toBeNull();
  });

  it('gives null when the URL ends without a file name', () => {
    expect(toPhotoFileName('http://webshop:3001/api/uploads/')).toBeNull();
  });
});
