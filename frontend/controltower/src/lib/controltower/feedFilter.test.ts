import { describe, expect, it } from 'vitest';
import { ALL_PARTNERS, filterEventsByPartner, partnerLabel, partnerOptions } from './feedFilter';
import type { ControlTowerEvent } from './alerts';

// US-CT-07: filter the message feed by partner
function event(message_type: string, source: string, sent_at: string): ControlTowerEvent {
  return { meta: { message_type, source, sent_at }, data: {} };
}

// Newest first, like the feed
const feed = [
  event('picked_up', 'dhl', '2026-12-08T12:00:00Z'),
  event('po_dispatched', 'hongkong', '2026-12-08T11:00:00Z'),
  event('sent_to_print', 'warehouse', '2026-12-08T10:00:00Z'),
  event('customs_hold', 'hongkong', '2026-12-08T09:00:00Z'),
  event('order_created', 'webshop', '2026-12-08T08:00:00Z'),
];

describe('filterEventsByPartner', () => {
  it('shows only the messages of the chosen partner, newest first', () => {
    expect(filterEventsByPartner(feed, 'hongkong').map((ev) => ev.meta.message_type)).toEqual(['po_dispatched', 'customs_hold']);
  });

  it('shows every message for All partners', () => {
    expect(filterEventsByPartner(feed, ALL_PARTNERS)).toEqual(feed);
  });

  it('shows nothing for a partner without messages', () => {
    expect(filterEventsByPartner(feed, 'printing')).toEqual([]);
  });
});

describe('partnerOptions', () => {
  it('lists All partners first and then every partner in supply chain order, with the number of messages', () => {
    expect(partnerOptions(feed)).toEqual([
      { value: '', label: 'All partners (5)' },
      { value: 'webshop', label: 'Web shop (1)' },
      { value: 'warehouse', label: 'Warehouse (1)' },
      { value: 'hongkong', label: 'Hong Kong supplier (2)' },
      { value: 'printing', label: 'Printing (0)' },
      { value: 'dhl', label: 'DHL (1)' },
    ]);
  });
});

describe('partnerLabel', () => {
  it('names the partner as the operator knows it', () => {
    expect(partnerLabel('hongkong')).toBe('Hong Kong supplier');
    expect(partnerLabel('webshop')).toBe('Web shop');
    expect(partnerLabel('dhl')).toBe('DHL');
  });

  it('keeps an unknown source as it is', () => {
    expect(partnerLabel('controltower')).toBe('controltower');
  });
});
