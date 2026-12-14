import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database and fake control tower, so the test needs no SQLite and no network (US-PR-07)
const { findMany, update, sendPrintBreakdownEvent } = vi.hoisted(() => ({
  findMany: vi.fn(),
  update: vi.fn(),
  sendPrintBreakdownEvent: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({
  prisma: {
    printJob: { findMany, update },
    // A batch transaction: the updates are already started, so just wait for all of them
    $transaction: (updates: Promise<unknown>[]) => Promise.all(updates),
  },
}));
vi.mock('../src/services/partnerClients.js', () => ({ bookShipment: vi.fn() }));
// #288: the events go through the outbox; true = the control tower has the event now
vi.mock('../src/services/controlTowerEvents.js', () => ({
  sendPrintBreakdownEvent,
  sendPrintStartedEvent: vi.fn(),
  sendPrintedEvent: vi.fn(),
  sendPrintRepairedEvent: vi.fn(),
}));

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
});

describe('reportBreakdown', () => {
  it('gives every affected job status machine_breakdown and remembers its old status', async () => {
    findMany.mockResolvedValue(jobs);
    sendPrintBreakdownEvent.mockResolvedValue(true);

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

    const [sentJobs, sentRepairAt] = sendPrintBreakdownEvent.mock.calls[0];
    expect(sentJobs.map((job: { id: number }) => job.id)).toEqual([1, 2, 3]);
    expect(sentRepairAt).toBe(repairAt);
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
    sendPrintBreakdownEvent.mockResolvedValue(false); // the outbox sends it again later

    const result = await service.reportBreakdown([3], repairAt, now);

    expect(result.printJobs[0].status).toBe('machine_breakdown');
    expect(result.controlTowerNotified).toBe(false);
  });
});
