import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database and fake control tower, so the test needs no SQLite and no network (US-PR-08)
const { findMany, update, sendPrintRepairedEvent } = vi.hoisted(() => ({
  findMany: vi.fn(),
  update: vi.fn(),
  sendPrintRepairedEvent: vi.fn(),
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
  sendPrintRepairedEvent,
  sendPrintBreakdownEvent: vi.fn(),
  sendPrintStartedEvent: vi.fn(),
  sendPrintedEvent: vi.fn(),
}));

import { PrintJobService } from '../src/services/PrintJobService.js';

const service = new PrintJobService();

// Broken jobs: order 102 has two of them, order 101 has one
const brokenJobs = [
  { id: 1, printNumber: 'PRN-000001', orderNumber: 'ORD-2026-000101', status: 'machine_breakdown', statusBeforeBreakdown: 'waiting_for_blanks' },
  { id: 2, printNumber: 'PRN-000002', orderNumber: 'ORD-2026-000102', status: 'machine_breakdown', statusBeforeBreakdown: 'ready_to_print' },
  { id: 3, printNumber: 'PRN-000003', orderNumber: 'ORD-2026-000102', status: 'machine_breakdown', statusBeforeBreakdown: 'started' },
];

beforeEach(() => {
  vi.resetAllMocks();
  // update() returns the job with the new values, like Prisma does
  update.mockImplementation(async ({ where, data }) => ({ ...brokenJobs.find((job) => job.id === where.id), ...data }));
  sendPrintRepairedEvent.mockResolvedValue(true); // the control tower answers, unless a test says otherwise
});

describe('reportRepaired', () => {
  it('puts every repaired job back to its old status and clears the breakdown details', async () => {
    findMany.mockResolvedValueOnce(brokenJobs).mockResolvedValueOnce([]); // 2nd call: no job still broken

    const result = await service.reportRepaired([1, 2, 3]);

    expect(update).toHaveBeenCalledWith({
      where: { id: 3 },
      data: { status: 'started', statusBeforeBreakdown: null, expectedRepairAt: null },
    });
    expect(result.printJobs.map((job) => job.status)).toEqual(['waiting_for_blanks', 'ready_to_print', 'started']);
  });

  it('tells the control tower which orders are repaired', async () => {
    findMany.mockResolvedValueOnce(brokenJobs).mockResolvedValueOnce([]);

    const result = await service.reportRepaired([1, 2, 3]);

    expect(sendPrintRepairedEvent).toHaveBeenCalledWith(['ORD-2026-000101', 'ORD-2026-000102'], [1, 2, 3]);
    expect(result.controlTowerNotified).toBe(true);
  });

  it('does not report an order as repaired while another job of it is still broken', async () => {
    // Only job 2 is repaired; job 3 of the same order is still broken
    findMany.mockResolvedValueOnce([brokenJobs[1]]).mockResolvedValueOnce([{ orderNumber: 'ORD-2026-000102' }]);

    const result = await service.reportRepaired([2]);

    expect(result.printJobs[0].status).toBe('ready_to_print');
    expect(result.repairedOrderNumbers).toEqual([]);
    expect(sendPrintRepairedEvent).not.toHaveBeenCalled();
  });

  it('answers 404 when a chosen print job does not exist', async () => {
    findMany.mockResolvedValueOnce([brokenJobs[0]]);

    await expect(service.reportRepaired([1, 99])).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses a job without a machine breakdown with 409, and changes nothing', async () => {
    findMany.mockResolvedValueOnce([brokenJobs[0], { ...brokenJobs[1], status: 'started' }]);

    await expect(service.reportRepaired([1, 2])).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
    expect(update).not.toHaveBeenCalled();
  });

  it('keeps the repair and reports a warning when the control tower cannot be reached', async () => {
    findMany.mockResolvedValueOnce([brokenJobs[0]]).mockResolvedValueOnce([]);
    sendPrintRepairedEvent.mockResolvedValue(false); // the outbox sends it again later

    const result = await service.reportRepaired([1]);

    expect(result.printJobs[0].status).toBe('waiting_for_blanks');
    expect(result.controlTowerNotified).toBe(false);
  });
});
