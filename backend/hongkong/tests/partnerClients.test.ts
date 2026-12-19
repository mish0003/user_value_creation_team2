import { describe, expect, it } from 'vitest';
import { poDispatchedData } from '../src/services/partnerClients.js';

// The dispatch notice (contracts.md, section 6). The outbox sends it; see tests/outbox.test.ts.
describe('poDispatchedData', () => {
  it('builds po_dispatched in the contract format, with the ETA as midnight UTC', () => {
    expect(poDispatchedData({
      poNumber: 'PO-2026-000045',
      dispatchedAt: new Date('2026-11-29T10:00:00Z'),
      eta: '2026-12-14',
      lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 200 }],
    })).toEqual({
      po_number: 'PO-2026-000045',
      lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 200 }],
      dispatched_at: '2026-11-29T10:00:00.000Z',
      eta: '2026-12-14T00:00:00Z',
    });
  });
});
