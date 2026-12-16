import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { EVENT_TYPES, orderNumbersOf, parseEvent } from '../src/lib/eventSchemas.js';
import { example, examples } from './helpers/events.js';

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

describe('parseEvent', () => {
  it('has an example for every event type in contracts.md section 6', () => {
    expect(Object.keys(examples).sort()).toEqual([...EVENT_TYPES].sort());
  });

  it.each(EVENT_TYPES)('accepts a valid %s event', (type) => {
    expect(parseEvent(example(type)).meta.message_type).toBe(type);
  });

  it('rejects an unknown event type', () => {
    const body = example('sent_to_print');
    body.meta.message_type = 'teleported';
    expect(fieldsOf(body)).toEqual(['meta.message_type']);
  });

  it('rejects an event from the wrong source', () => {
    const body = example('delivered');
    body.meta.source = 'warehouse';
    expect(fieldsOf(body)).toEqual(['meta.source']);
  });

  it('requires the meta fields from contracts.md section 2', () => {
    expect(fieldsOf({ meta: {}, data: {} })).toEqual(
      expect.arrayContaining(['meta.message_id', 'meta.message_type', 'meta.source', 'meta.sent_at', 'meta.version']),
    );
  });

  it('requires a UUID message_id and version 1', () => {
    const body = example('sent_to_print');
    body.meta.message_id = 'abc';
    (body.meta as { version: number }).version = 2;
    expect(fieldsOf(body)).toEqual(['meta.message_id', 'meta.version']);
  });

  it('names the missing data fields with a data. prefix', () => {
    const body = example('delivery_failed');
    delete body.data.reason;
    body.data.order_number = 'ORD-123';
    expect(fieldsOf(body).sort()).toEqual(['data.order_number', 'data.reason']);
  });

  it('rejects a body without data', () => {
    const body = example('sent_to_print') as { meta: unknown; data?: unknown };
    delete body.data;
    expect(fieldsOf(body)).toEqual(['data']);
  });

  // US-CT-03: both stock events come from the warehouse
  it('only accepts low_stock, low_stock_resolved and goods_received from the warehouse', () => {
    for (const type of ['low_stock', 'low_stock_resolved', 'goods_received']) {
      const body = example(type);
      body.meta.source = 'hongkong';
      expect(fieldsOf(body)).toEqual(['meta.source']);
    }
  });

  it('requires the SKU, the available quantity and the reorder point in low_stock', () => {
    const body = example('low_stock');
    delete body.data.sku;
    body.data.available_quantity = -1;
    delete body.data.reorder_point;
    expect(fieldsOf(body).sort()).toEqual(['data.available_quantity', 'data.reorder_point', 'data.sku']);
  });

  it('accepts low_stock with 0 available and an optional reorder quantity of at least 1', () => {
    const body = example('low_stock');
    body.data.available_quantity = 0;
    body.data.reorder_quantity = 50;
    expect(fieldsOf(body)).toEqual([]);
    body.data.reorder_quantity = 0;
    expect(fieldsOf(body)).toEqual(['data.reorder_quantity']);
  });

  it('requires the SKU, the available quantity and the reorder point in low_stock_resolved', () => {
    const body = example('low_stock_resolved');
    delete body.data.sku;
    body.data.available_quantity = -1;
    delete body.data.reorder_point;
    expect(fieldsOf(body).sort()).toEqual(['data.available_quantity', 'data.reorder_point', 'data.sku']);
  });

  it('requires a PO number, at least one line and received_at in goods_received', () => {
    const body = example('goods_received');
    body.data.po_number = 'PO-46';
    body.data.lines = [];
    body.data.received_at = '2026-12-18';
    expect(fieldsOf(body).sort()).toEqual(['data.lines', 'data.po_number', 'data.received_at']);
  });

  it('keeps extra data fields', () => {
    const body = example('sent_to_print');
    body.data.note = 'blanks picked';
    expect(parseEvent(body).data.note).toBe('blanks picked');
  });

  it('accepts PO numbers and leg on DHL events', () => {
    const body = example('in_transit');
    body.data.order_number = 'PO-2026-000045';
    body.data.leg = 'hk_to_warehouse';
    expect(fieldsOf(body)).toEqual([]);
  });
});

describe('orderNumbersOf', () => {
  it('uses order_number for single-order events', () => {
    expect(orderNumbersOf(parseEvent(example('in_transit')))).toEqual(['ORD-2026-000123']);
  });

  it('uses affected_order_numbers for print breakdowns', () => {
    expect(orderNumbersOf(parseEvent(example('print_breakdown')))).toEqual(['ORD-2026-000123', 'ORD-2026-000124']);
  });

  it('returns no order numbers for feed-only events', () => {
    expect(orderNumbersOf(parseEvent(example('po_dispatched')))).toEqual([]);
    expect(orderNumbersOf(parseEvent(example('rejected_demand')))).toEqual([]);
    expect(orderNumbersOf(parseEvent(example('low_stock')))).toEqual([]);
    expect(orderNumbersOf(parseEvent(example('goods_received')))).toEqual([]);
  });
});
