import { describe, expect, it } from 'vitest';
import { formatEventDetails, getEventOrderNumbers, getEventReference, type ControlTowerEvent } from './alerts';

// US-CT-06: Hong Kong dispatch notices in the message feed
const dispatchNotice: ControlTowerEvent = {
  meta: { message_id: '3f0c1a52-7e1b-4c55-9a7e-0d2b8f4e6a10', message_type: 'po_dispatched', source: 'hongkong', sent_at: '2026-11-29T10:00:01Z' },
  data: {
    po_number: 'PO-2026-000045',
    lines: [
      { line_number: 1, sku: 'SKU02LW', quantity: 200 },
      { line_number: 2, sku: 'SKU01SB', quantity: 100 },
    ],
    dispatched_at: '2026-11-29T10:00:00Z',
    eta: '2026-12-14T00:00:00Z',
  },
};

describe('Hong Kong dispatch notice in the activity log (US-CT-06)', () => {
  it('shows the PO number as its reference', () => {
    expect(getEventReference(dispatchNotice)).toBe('PO-2026-000045');
    expect(getEventOrderNumbers(dispatchNotice)).toEqual([]);
  });

  it('shows the SKUs and quantities on the way and the ETA at the warehouse', () => {
    expect(formatEventDetails(dispatchNotice)).toBe('SKU02LW × 200, SKU01SB × 100, eta: 14 Dec 2026, 01:00 CET');
  });

  it('still shows the ETA when a notice has no lines', () => {
    const withoutLines = { ...dispatchNotice, data: { po_number: 'PO-2026-000045', eta: '2026-12-14T00:00:00Z' } };
    expect(formatEventDetails(withoutLines)).toBe('eta: 14 Dec 2026, 01:00 CET');
  });

  it('does not add lines to other messages that carry lines', () => {
    const rejected: ControlTowerEvent = { meta: { message_type: 'rejected_demand', source: 'webshop', sent_at: '2026-11-29T10:00:00Z' }, data: { lines: [{ sku: 'SKU02LW', requested: 5, available: 3 }] } };
    expect(formatEventDetails(rejected)).toBe('-');
  });
});