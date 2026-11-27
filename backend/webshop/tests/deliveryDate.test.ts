import { describe, it, expect } from 'vitest';
import { calculatePromisedDeliveryDate, isRequiredDateAllowed } from '../src/lib/deliveryDate.js';

// Business rule (web shop ERD): promised delivery date = order date + 5 working days (Monday to Friday)
describe('calculatePromisedDeliveryDate', () => {
  it('adds 5 working days to an order placed on a Monday', () => {
    // Monday 23-11-2026 -> Monday 30-11-2026
    expect(calculatePromisedDeliveryDate(new Date('2026-11-23T10:00:00Z'))).toBe('2026-11-30');
  });

  it('skips the weekend for an order placed on a Wednesday', () => {
    // Wednesday 25-11-2026 -> Thu, Fri, (weekend), Mon, Tue, Wed -> Wednesday 02-12-2026
    expect(calculatePromisedDeliveryDate(new Date('2026-11-25T10:00:00Z'))).toBe('2026-12-02');
  });

  it('starts counting on Monday for an order placed on a Saturday', () => {
    // Saturday 28-11-2026 -> Mon, Tue, Wed, Thu, Fri -> Friday 04-12-2026
    expect(calculatePromisedDeliveryDate(new Date('2026-11-28T10:00:00Z'))).toBe('2026-12-04');
  });

  it('works across the end of the year', () => {
    // Thursday 31-12-2026 -> Fri 01-01, (weekend), Mon, Tue, Wed, Thu -> Thursday 07-01-2027
    expect(calculatePromisedDeliveryDate(new Date('2026-12-31T10:00:00Z'))).toBe('2027-01-07');
  });
});

// Business rule (web shop ERD): required delivery date >= promised delivery date
describe('isRequiredDateAllowed', () => {
  it('allows the promised date itself and any later date', () => {
    expect(isRequiredDateAllowed('2026-12-02', '2026-12-02')).toBe(true);
    expect(isRequiredDateAllowed('2026-12-10', '2026-12-02')).toBe(true);
  });

  it('refuses a date before the promised date', () => {
    expect(isRequiredDateAllowed('2026-12-01', '2026-12-02')).toBe(false);
  });
});
