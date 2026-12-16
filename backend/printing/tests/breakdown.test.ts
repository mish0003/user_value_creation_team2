import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database and fake control tower, so the test needs no SQLite and no network (US-PR-07)
const { findMany, update, savePrintBreakdownEvent, deliverNow } = vi.hoisted(() => ({
  findMany: vi.fn(),
  update: vi.fn(),
  savePrintBreakdownEvent: vi.fn(),
  deliverNow: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => {
  const printJob = { findMany, update };
  // $transaction runs the callback with the same fake printJob, like a real transaction would
  return { prisma: { printJob, $transaction: async (callback: (tx: unknown) => unknown) => callback({ printJob }) } };
});
vi.mock('../src/services/partnerClients.js', () => ({ bookShipment: vi.fn() }));
// #288: the event is saved in the outbox (in the transaction) and sent after the commit
vi.mock('../src/services/controlTowerEvents.js', () => ({
  savePrintBreakdownEvent,
  savePrintStartedEvent: vi.fn(),
  savePrintedEvent: vi.fn(),
  savePrintRepairedEvent: vi.fn(),
}));
// true = the control tower has the event now
vi.mock('../src/services/OutboxService.js', () => ({ outboxService: { deliverNow } }));
const savedMessage = { id: 1, target: 'controltower', messageType: 'print_breakdown', payload: '{}' };

import { PrintJobService } from '../src/services/PrintJobService.js';

const service = new PrintJobService();
const now = new Date('2026-12-03T10:00:00Z');
const repairAt = new Date('2026-12-03T14:00:00Z'); // 4 hours later

// Two jobs of the same order and one of another order, not printed yet
const jobs = [
  { id: 1, printNumber: 'PRN-000001', orderNumber: 'ORD-2026-000101', status: 'waiting_for_blanks' },
  { id: 2, printNumber: 'PRN-000002', orderNumber: 'ORD-2026-000102', status: 'ready_to_print' },
  { id: 3, printNumber: 'PRN-000003', orderNumber: 'ORD-2026-000102', status: 'started' },
];

beforeEach(() => {
  vi.resetAllMocks();
  // update() returns the job with the new values, like Prisma does
  update.mockImplementation(async ({ where, data }) => ({ ...jobs.find((job) => job.id === where.id), ...data }));
  savePrintBreakdownEvent.mockResolvedValue(savedMessage);
  deliverNow.mockResolvedValue(true); // the control tower answers, unless a test says otherwise
});

describe('reportBreakdown', () => {
  it('gives every affected job status machine_breakdown and remembers its old status', async () => {
    findMany.mockResolvedValue(jobs);

    const result = await service.reportBreakdown([1, 2, 3], repairAt, now);

    expect(update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { status: 'machine_breakdown', statusBeforeBreakdown: 'ready_to_print', expectedRepairAt: repairAt },
    });
    expect(result.printJobs.map((job) => job.status)).toEqual(['machine_breakdown', 'machine_breakdown', 'machine_breakdown']);
    expect(result.controlTowerNotified).toBe(true);
  });

  it('tells the control tower with the affected jobs and the repair time', async () => {
    findMany.mockResolvedValue(jobs);

    await service.reportBreakdown([1, 2, 3], repairAt, now);

    const [savedJobs, savedRepairAt] = savePrintBreakdownEvent.mock.calls[0];
    expect(savedJobs.map((job: { id: number }) => job.id)).toEqual([1, 2, 3]);
    expect(savedRepairAt).toBe(repairAt);
    // Review #289: saved inside the transaction, sent only after it
    expect(deliverNow).toHaveBeenCalledWith(savedMessage);
    expect(savePrintBreakdownEvent.mock.invocationCallOrder[0]).toBeLessThan(deliverNow.mock.invocationCallOrder[0]);
  });

  it('changes nothing when the event cannot be saved (review #289)', async () => {
    findMany.mockResolvedValue(jobs);
    savePrintBreakdownEvent.mockRejectedValue(new Error('outbox insert failed'));

    await expect(service.reportBreakdown([1, 2, 3], repairAt, now)).rejects.toThrow('outbox insert failed');
    expect(deliverNow).not.toHaveBeenCalled(); // the real rollback is tested in outboxTransaction.integration.test.ts
  });

  it('refuses a repair time in the past with 400', async () => {
    await expect(service.reportBreakdown([1], new Date('2026-12-03T09:00:00Z'), now))
      .rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('answers 404 when a chosen print job does not exist', async () => {
    findMany.mockResolvedValue([jobs[0]]);

    await expect(service.reportBreakdown([1, 99], repairAt, now)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses a job that is already printed with 409, and changes nothing', async () => {
    findMany.mockResolvedValue([jobs[0], { ...jobs[1], status: 'printed' }]);

    await expect(service.reportBreakdown([1, 2], repairAt, now)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
    expect(update).not.toHaveBeenCalled();
  });

  it('keeps the breakdown and reports a warning when the control tower cannot be reached', async () => {
    findMany.mockResolvedValue([jobs[2]]);
    deliverNow.mockResolvedValue(false); // the outbox sends it again later

    const result = await service.reportBreakdown([3], repairAt, now);

    expect(result.printJobs[0].status).toBe('machine_breakdown');
    expect(result.controlTowerNotified).toBe(false);
  });
});
