import { describe, expect, it, vi } from 'vitest';
import {
  loadReservationStatus,
  reservationStatusLabel,
  reservationSummary,
  type ReservationLine,
} from './reservationStatus';

const line = (line_number: number, status: string): ReservationLine => ({
  reservation_ref: `RES-00000${line_number}`, line_number, sku: 'SKU02LW', quantity: 2, status,
  updated_at: '2026-12-03T10:00:00.000Z',
});

const answer = (status: number, body: unknown) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('reservation status of an order (US-WH-14)', () => {
  it('asks the warehouse with the order number', async () => {
    const fetcher = answer(200, { data: { reservations: [line(1, 'reserved')] } });

    await loadReservationStatus('ORD-2026-000101', fetcher);

    expect(fetcher.mock.calls[0][0]).toMatch(/\/warehouse\/api\/reservations\?order_number=ORD-2026-000101$/);
  });

  it('returns every order line with its status, in line order', async () => {
    const fetcher = answer(200, { data: { reservations: [line(2, 'released'), line(1, 'picked')] } });

    const result = await loadReservationStatus('ORD-2026-000102', fetcher);

    expect(result).toEqual({ kind: 'found', lines: [line(1, 'picked'), line(2, 'released')] });
  });

  it('says there is no reservation when the warehouse answers 404', async () => {
    const result = await loadReservationStatus('ORD-2026-000999', answer(404, { error: { code: 'NOT_FOUND' } }));

    expect(result).toEqual({ kind: 'none', message: 'The warehouse has no reservation for ORD-2026-000999.' });
  });

  it('is unavailable when the warehouse cannot be reached or answers with an error', async () => {
    expect((await loadReservationStatus('ORD-2026-000101', vi.fn().mockRejectedValue(new Error('fetch failed')))).kind)
      .toBe('unavailable');
    expect((await loadReservationStatus('ORD-2026-000101', answer(500, {}))).kind).toBe('unavailable');
    expect((await loadReservationStatus('ORD-2026-000101', answer(200, { data: {} }))).kind).toBe('unavailable');
  });

  it('shows reserved, picked and released in the words of the operator', () => {
    expect(reservationStatusLabel('reserved')).toBe('Reserved (stock held)');
    expect(reservationStatusLabel('picked')).toBe('Picked (sent to print)');
    expect(reservationStatusLabel('released')).toBe('Released (stock given back)');
  });

  it('sums up whether stock is held for the order', () => {
    expect(reservationSummary([line(1, 'reserved'), line(2, 'reserved')])).toBe('Stock is held for every line.');
    expect(reservationSummary([line(1, 'picked')])).toBe('Every line is picked: the blanks went to printing.');
    expect(reservationSummary([line(1, 'released')])).toBe('No stock is held: every line was released.');
    expect(reservationSummary([line(1, 'reserved'), line(2, 'released')])).toBe('Stock is held for 1 of 2 lines.');
  });
});
