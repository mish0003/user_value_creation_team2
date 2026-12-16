import { describe, it, expect, vi, beforeEach } from 'vitest';

// #288: the 4 control tower events are saved in the outbox. A fake outbox, so we only check
// which event is saved, with which data, and in which database (the caller's transaction, review #289).
const { save } = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('../src/services/OutboxService.js', () => ({ outboxService: { save } }));

import {
  savePrintBreakdownEvent,
  savePrintedEvent,
  savePrintRepairedEvent,
  savePrintStartedEvent,
} from '../src/services/controlTowerEvents.js';

// Stands for the transaction of the caller
const transaction = { outboxMessage: {} } as never;
const savedMessage = { id: 1, target: 'controltower', messageType: 'print_started', payload: '{}' };

beforeEach(() => {
  vi.resetAllMocks();
  save.mockResolvedValue(savedMessage);
});

describe('savePrintStartedEvent', () => {
  it('saves print_started in the transaction of the caller and gives the saved message back', async () => {
    const message = await savePrintStartedEvent({ id: 3, orderNumber: 'ORD-2026-000102' }, transaction);

    expect(save).toHaveBeenCalledWith('print_started', { order_number: 'ORD-2026-000102', print_job_id: 3 }, transaction);
    expect(message).toBe(savedMessage); // the caller sends this message after the commit
  });
});

describe('savePrintBreakdownEvent', () => {
  it('saves print_breakdown with each affected order once, the print job ids and the repair time', async () => {
    await savePrintBreakdownEvent(
      [
        { id: 2, orderNumber: 'ORD-2026-000102' },
        { id: 3, orderNumber: 'ORD-2026-000102' },
        { id: 4, orderNumber: 'ORD-2026-000104' },
      ],
      new Date('2026-12-03T14:00:00Z'),
      transaction,
    );

    expect(save).toHaveBeenCalledWith('print_breakdown', {
      affected_order_numbers: ['ORD-2026-000102', 'ORD-2026-000104'],
      affected_print_job_ids: [2, 3, 4],
      expected_repair_at: '2026-12-03T14:00:00.000Z',
    }, transaction);
  });
});

describe('savePrintRepairedEvent', () => {
  it('saves print_repaired with the repaired orders and the print job ids', async () => {
    await savePrintRepairedEvent(['ORD-2026-000102'], [2, 3], transaction);

    expect(save).toHaveBeenCalledWith('print_repaired', {
      affected_order_numbers: ['ORD-2026-000102'],
      affected_print_job_ids: [2, 3],
    }, transaction);
  });
});

describe('savePrintedEvent', () => {
  it('saves one printed event for the order with all its print job ids', async () => {
    await savePrintedEvent([
      { id: 3, orderNumber: 'ORD-2026-000102' },
      { id: 4, orderNumber: 'ORD-2026-000102' },
    ], transaction);

    expect(save).toHaveBeenCalledWith('printed', { order_number: 'ORD-2026-000102', print_job_ids: [3, 4] }, transaction);
  });
});
