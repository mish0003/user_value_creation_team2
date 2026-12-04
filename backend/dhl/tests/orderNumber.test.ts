import { describe, it, expect } from 'vitest';
import { isValidOrderNumber, isValidShipmentStatus } from '../src/lib/orderNumber.js';

describe('isValidOrderNumber', () => {
  it('accepts a valid order number', () => {
    expect(isValidOrderNumber('ORD-2026-000123')).toBe(true);
  });

  it('rejects random text or empty string', () => {
    expect(isValidOrderNumber('hello')).toBe(false);
    expect(isValidOrderNumber('')).toBe(false);
  });

  it('rejects wrong year or sequence length', () => {
    expect(isValidOrderNumber('ORD-26-000123')).toBe(false);
    expect(isValidOrderNumber('ORD-2026-123')).toBe(false);
  });

  it('rejects lowercase or extra characters', () => {
    expect(isValidOrderNumber('ord-2026-000123')).toBe(false);
    expect(isValidOrderNumber('ORD-2026-000123x')).toBe(false);
  });
});

describe('isValidShipmentStatus', () => {
  it('accepts contract shipment statuses', () => {
    expect(isValidShipmentStatus('booked')).toBe(true);
    expect(isValidShipmentStatus('picked_up')).toBe(true);
    expect(isValidShipmentStatus('in_transit')).toBe(true);
    expect(isValidShipmentStatus('delivered')).toBe(true);
    expect(isValidShipmentStatus('failed_delivery')).toBe(true);
    expect(isValidShipmentStatus('unknown')).toBe(true);
  });

  it('rejects invalid statuses', () => {
    expect(isValidShipmentStatus('LABEL_CREATED')).toBe(false);
    expect(isValidShipmentStatus('invalid_status')).toBe(false);
  });
});
