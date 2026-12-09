import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { parseEvent } from '../src/lib/eventSchemas.js';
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
