import { describe, it, expect, vi, beforeEach } from 'vitest';

// #288: the 4 control tower events go through the outbox. A fake outbox, so we only check
// which event is saved, with which data, and what the function returns.
const { save, deliver } = vi.hoisted(() => ({ save: vi.fn(), deliver: vi.fn() }));
vi.mock('../src/services/OutboxService.js', () => ({ outboxService: { save, deliver } }));

import {
  sendPrintBreakdownEvent,
  sendPrintedEvent,
  sendPrintRepairedEvent,
  sendPrintStartedEvent,
} from '../src/services/controlTowerEvents.js';

const savedMessage = { id: 1, target: 'controltower', messageType: 'print_started', payload: '{}' };

beforeEach(() => {
  vi.resetAllMocks();
  save.mockResolvedValue(savedMessage);
  deliver.mockResolvedValue([true]); // the control tower answers, unless a test says otherwise
});

describe('sendPrintStartedEvent', () => {
  it('saves print_started in the outbox first, then sends it', async () => {
    const delivered = await sendPrintStartedEvent({ id: 3, orderNumber: 'ORD-2026-000102' });

    expect(save).toHaveBeenCalledWith('print_started', { order_number: 'ORD-2026-000102', print_job_id: 3 });
    expect(deliver).toHaveBeenCalledWith([savedMessage]);
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(deliver.mock.invocationCallOrder[0]);
    expect(delivered).toBe(true);
  });

  it('gives false when the control tower is down; the event stays in the outbox for later', async () => {
    deliver.mockResolvedValue([false]);

    const delivered = await sendPrintStartedEvent({ id: 3, orderNumber: 'ORD-2026-000102' });

    expect(save).toHaveBeenCalledOnce(); // saved, so the retry timer will send it
    expect(delivered).toBe(false);
  });
});

describe('sendPrintBreakdownEvent', () => {
  it('saves print_breakdown with each affected order once, the print job ids and the repair time', async () => {
    await sendPrintBreakdownEvent(
      [
        { id: 2, orderNumber: 'ORD-2026-000102' },
        { id: 3, orderNumber: 'ORD-2026-000102' },
        { id: 4, orderNumber: 'ORD-2026-000104' },
      ],
      new Date('2026-12-03T14:00:00Z'),
    );

    expect(save).toHaveBeenCalledWith('print_breakdown', {
      affected_order_numbers: ['ORD-2026-000102', 'ORD-2026-000104'],
      affected_print_job_ids: [2, 3, 4],
      expected_repair_at: '2026-12-03T14:00:00.000Z',
    });
  });
});

describe('sendPrintRepairedEvent', () => {
  it('saves print_repaired with the repaired orders and the print job ids', async () => {
    await sendPrintRepairedEvent(['ORD-2026-000102'], [2, 3]);

    expect(save).toHaveBeenCalledWith('print_repaired', {
      affected_order_numbers: ['ORD-2026-000102'],
      affected_print_job_ids: [2, 3],
    });
  });
});

describe('sendPrintedEvent', () => {
  it('saves one printed event for the order with all its print job ids', async () => {
    await sendPrintedEvent([
      { id: 3, orderNumber: 'ORD-2026-000102' },
      { id: 4, orderNumber: 'ORD-2026-000102' },
    ]);

    expect(save).toHaveBeenCalledWith('printed', { order_number: 'ORD-2026-000102', print_job_ids: [3, 4] });
  });
});
