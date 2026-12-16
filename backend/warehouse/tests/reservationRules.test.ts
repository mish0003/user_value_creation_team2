import { describe, it, expect } from 'vitest';
import { formatReservationRef } from '../src/lib/reservations.js';
import { isValidOrderNumber } from '../src/lib/orderNumber.js';

describe('formatReservationRef', () => {
  it('pads the number to 6 digits', () => {
    expect(formatReservationRef(881)).toBe('RES-000881');
  });

  it('formats the first reservation', () => {
    expect(formatReservationRef(1)).toBe('RES-000001');
  });
});

describe('isValidOrderNumber', () => {
  it('accepts ORD-2026-000123', () => {
    expect(isValidOrderNumber('ORD-2026-000123')).toBe(true);
  });

  it.each(['ORD-26-000123', 'ORD-2026-123', 'ord-2026-000123', 'PO-2026-000045', ''])('rejects %s', (value) => {
    expect(isValidOrderNumber(value)).toBe(false);
  });
});
