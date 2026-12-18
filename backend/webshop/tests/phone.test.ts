import { describe, expect, it } from 'vitest';
import { isPhoneNumber } from '../src/lib/phone.js';

describe('isPhoneNumber', () => {
  it.each(['+31 6 12345678', '0612345678', '0118-489000', '+359 (88) 123 4567'])('accepts %s', (value) => {
    expect(isPhoneNumber(value)).toBe(true);
  });

  it.each(['', '12345', 'call me', '06123456ab', '31+612345678', '1234567890123456'])('rejects "%s"', (value) => {
    expect(isPhoneNumber(value)).toBe(false);
  });
});
