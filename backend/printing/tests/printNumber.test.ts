import { describe, it, expect } from 'vitest';
import { toPrintNumber } from '../src/lib/printNumber.js';

// Printing's own number: PRN- + the print job id with 6 digits
describe('toPrintNumber', () => {
  it('makes PRN- plus the id with 6 digits', () => {
    expect(toPrintNumber(4)).toBe('PRN-000004');
  });

  it('keeps working for larger ids', () => {
    expect(toPrintNumber(123456)).toBe('PRN-123456');
  });
});
