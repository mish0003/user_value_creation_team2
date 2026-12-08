import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { parseEvent } from '../src/lib/eventSchemas.js';
import { openCustomsHolds, ordersMarkedForShipment, ordersNeedingSkus, skusOf, type StoredEvent } from '../src/lib/customs.js';
import { example } from './helpers/events.js';

// Returns the "field" names a ZodError would show in details[]
function fieldsOf(body: unknown): string[] {
  try {
    parseEvent(body);
  } catch (error) {
    if (error instanceof ZodError) return error.issues.map((issue) => issue.path.join('.'));
    throw error;
  }
  return [];
}

let nextId = 1;
// A stored event as the events table keeps it
function stored(messageType: string, data: Record<string, unknown>, sentAt: string, orderNumbers: string[] = []) {
  return { id: nextId++, messageType, sentAt: new Date(sentAt), envelope: JSON.stringify({ meta: {}, data }), orderNumbers: JSON.stringify(orderNumbers) };
}
const hold = (asn: string, sentAt: string, orders: string[] = []) => stored('customs_hold', { asn_number: asn }, sentAt, orders);
const release = (asn: string, sentAt: string) => stored('customs_released', { asn_number: asn }, sentAt);

describe('customs events (US-CT-05)', () => {
  it('only accepts customs_hold and customs_released from Hong Kong', () => {
    for (const type of ['customs_hold', 'customs_released']) {
      expect(fieldsOf(example(type))).toEqual([]);
      const body = example(type);
      body.meta.source = 'warehouse';
      expect(fieldsOf(body)).toEqual(['meta.source']);
    }
  });

  it('requires the shipment, its lines, the customs location and the expected release date in customs_hold', () => {
    const body = example('customs_hold');
    delete body.data.asn_number;
    body.data.lines = [];
    body.data.customs_location = '';
    body.data.expected_release_date = '12-12-2026';
    expect(fieldsOf(body).sort()).toEqual(['data.asn_number', 'data.customs_location', 'data.expected_release_date', 'data.lines']);
  });

  it('requires the shipment and released_at in customs_released', () => {
    const body = example('customs_released');
    delete body.data.asn_number;
    body.data.released_at = '2026-11-29';
    expect(fieldsOf(body).sort()).toEqual(['data.asn_number', 'data.released_at']);
  });
});

describe('skusOf', () => {
  it('lists every SKU of the lines once', () => {
    expect(skusOf({ lines: [{ sku: 'SKU02LW' }, { sku: 'SKU01SB' }, { sku: 'SKU02LW' }] })).toEqual(['SKU02LW', 'SKU01SB']);
  });

  it('is empty without lines', () => {
    expect(skusOf({})).toEqual([]);
  });
});

describe('ordersNeedingSkus', () => {
  const created = (orderNumber: string, skus: string[]): StoredEvent =>
    stored('order_created', { order_number: orderNumber, lines: skus.map((sku, index) => ({ line_number: index + 1, sku })) }, '2026-11-28T10:00:00Z');

  it('returns the orders with at least one held SKU, each once and sorted', () => {
    const events = [
      created('ORD-2026-000125', ['SKU01SB', 'SKU02LW']),
      created('ORD-2026-000123', ['SKU02LW']),
      created('ORD-2026-000124', ['SKU03MP']),
      created('ORD-2026-000123', ['SKU02LW']), // a resent order_created
    ];
    expect(ordersNeedingSkus(events, ['SKU02LW'])).toEqual(['ORD-2026-000123', 'ORD-2026-000125']);
  });

  it('returns no orders when no order needs a held SKU', () => {
    expect(ordersNeedingSkus([created('ORD-2026-000124', ['SKU03MP'])], ['SKU02LW'])).toEqual([]);
  });
});

describe('openCustomsHolds', () => {
  it('keeps a hold open until its shipment is released', () => {
    expect(openCustomsHolds([hold('ASN-000044', '2026-12-01T10:00:00Z')])).toEqual(['ASN-000044']);
    expect(openCustomsHolds([hold('ASN-000044', '2026-12-01T10:00:00Z'), release('ASN-000044', '2026-12-02T10:00:00Z')])).toEqual([]);
  });

  it('looks at each shipment on its own', () => {
    const events = [
      hold('ASN-000044', '2026-12-01T10:00:00Z'),
      hold('ASN-000046', '2026-12-01T11:00:00Z'),
      release('ASN-000044', '2026-12-02T10:00:00Z'),
    ];
    expect(openCustomsHolds(events)).toEqual(['ASN-000046']);
  });

  it('uses the newest event per shipment, also when an older one arrives late', () => {
    // Held again after the release: still open, in whatever order the events are listed
    const events = [
      hold('ASN-000044', '2026-12-03T10:00:00Z'),
      release('ASN-000044', '2026-12-02T10:00:00Z'),
      hold('ASN-000044', '2026-12-01T10:00:00Z'),
    ];
    expect(openCustomsHolds(events)).toEqual(['ASN-000044']);
  });

  it('takes the event stored last when two have the same sent_at', () => {
    const events = [hold('ASN-000044', '2026-12-01T10:00:00Z'), release('ASN-000044', '2026-12-01T10:00:00Z')];
    expect(openCustomsHolds(events)).toEqual([]);
  });
});

describe('ordersMarkedForShipment', () => {
  it('collects the orders every hold of that shipment marked', () => {
    const holds = [
      hold('ASN-000044', '2026-12-01T10:00:00Z', ['ORD-2026-000123']),
      hold('ASN-000044', '2026-12-03T10:00:00Z', ['ORD-2026-000125', 'ORD-2026-000123']),
      hold('ASN-000046', '2026-12-01T10:00:00Z', ['ORD-2026-000124']),
    ];
    expect(ordersMarkedForShipment(holds, 'ASN-000044')).toEqual(['ORD-2026-000123', 'ORD-2026-000125']);
    expect(ordersMarkedForShipment(holds, 'ASN-000099')).toEqual([]);
  });
});
