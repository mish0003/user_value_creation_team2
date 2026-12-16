import { describe, it, expect } from 'vitest';
import { capacityDates } from './deliveryExceptionDetails';
const event = (type: string, date: string, time: string) => ({ meta: { message_type: type, source: 'dhl', sent_at: time }, data: { capacity_date: date, affected_order_numbers: ['ORD-2026-000123'] } });
describe('capacity alert date', () => { it('shows only still-active shortage dates for the affected order', () => { const events = [event('capacity_shortage_ended', '2026-12-05', '2026-12-05T10:00:00Z'), event('capacity_shortage', '2026-12-06', '2026-12-04T10:00:00Z'), event('capacity_shortage', '2026-12-05', '2026-12-04T10:00:00Z')]; expect(capacityDates('ORD-2026-000123', events)).toEqual(['2026-12-06']); expect(capacityDates('ORD-2026-999999', events)).toEqual([]); }); });
