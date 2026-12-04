import { describe, expect, it } from 'vitest';
import { canChangeReorderSettings, loadRole, parseRole, saveRole } from './role';

// A fake browser storage, so the test needs no browser
function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

describe('control tower role (US-CT-04)', () => {
  it('only a supervisor can change the reorder settings', () => {
    expect(canChangeReorderSettings('supervisor')).toBe(true);
    expect(canChangeReorderSettings('operator')).toBe(false);
  });

  it('treats anything other than supervisor as an operator', () => {
    expect(parseRole('supervisor')).toBe('supervisor');
    expect(parseRole('operator')).toBe('operator');
    expect(parseRole('admin')).toBe('operator');
    expect(parseRole(null)).toBe('operator');
  });

  it('starts as an operator when no role was chosen yet', () => {
    expect(loadRole(memoryStorage())).toBe('operator');
    expect(loadRole(null)).toBe('operator');
  });

  it('remembers the chosen role', () => {
    const storage = memoryStorage();

    saveRole('supervisor', storage);

    expect(loadRole(storage)).toBe('supervisor');
  });

  it('falls back to operator when the storage is blocked', () => {
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };

    expect(() => saveRole('supervisor', blocked)).not.toThrow();
    expect(loadRole(blocked)).toBe('operator');
  });
});
