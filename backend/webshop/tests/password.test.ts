import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword, PASSWORD_HASH_FOR_UNKNOWN_EMAIL } from '../src/lib/password.js';

describe('hashPassword / verifyPassword', () => {
  it('stores a bcrypt hash, never the password itself', async () => {
    const hash = await hashPassword('supersecret1');
    expect(hash).not.toContain('supersecret1');
    expect(hash).toMatch(/^\$2[aby]\$10\$/);
  });

  it('accepts the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('supersecret1');
    expect(await verifyPassword('supersecret1', hash)).toBe(true);
    expect(await verifyPassword('supersecret2', hash)).toBe(false);
    expect(await verifyPassword('', hash)).toBe(false);
  });

  it('gives the same password a different hash every time (random salt)', async () => {
    expect(await hashPassword('supersecret1')).not.toBe(await hashPassword('supersecret1'));
  });

  it('never matches a value that is not a bcrypt hash, e.g. the old seed placeholder', async () => {
    expect(await verifyPassword('not-set', 'not-set')).toBe(false);
    expect(await verifyPassword('x', '')).toBe(false);
  });

  it('has a real hash to compare against for unknown email addresses', async () => {
    expect(await verifyPassword('supersecret1', PASSWORD_HASH_FOR_UNKNOWN_EMAIL)).toBe(false);
  });
});
