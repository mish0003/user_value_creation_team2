import { describe, it, expect } from 'vitest';
import { openCapacityDates } from '../src/lib/capacity.js';
const row = (id: number, type: string, date: string, time: string) => ({ id, messageType: type, sentAt: new Date(time), envelope: JSON.stringify({ data: { capacity_date: date } }) });
describe('capacity shortage dates', () => {
    it('keeps another shortage date open when one ends', () => expect(openCapacityDates([row(1, 'capacity_shortage', '2026-12-05', '2026-12-04'), row(2, 'capacity_shortage', '2026-12-06', '2026-12-04'), row(3, 'capacity_shortage_ended', '2026-12-05', '2026-12-05')])).toEqual(['2026-12-06']));
    it('does not reopen from an older delayed message', () => expect(openCapacityDates([row(1, 'capacity_shortage_ended', '2026-12-05', '2026-12-05'), row(2, 'capacity_shortage', '2026-12-05', '2026-12-04')])).toEqual([]));
});
