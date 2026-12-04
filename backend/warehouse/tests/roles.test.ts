import { describe, it, expect } from 'vitest';
import { canChangeReorderSettings } from '../src/lib/roles.js';

// Business rule (US-CT-04): only users with the supervisor role can change the reorder point and quantity
describe('canChangeReorderSettings', () => {
  it('allows a supervisor', () => {
    expect(canChangeReorderSettings('supervisor')).toBe(true);
  });

  it('refuses an operator', () => {
    expect(canChangeReorderSettings('operator')).toBe(false);
  });

  it('refuses an unknown or empty role', () => {
    expect(canChangeReorderSettings('admin')).toBe(false);
    expect(canChangeReorderSettings('')).toBe(false);
  });
});
