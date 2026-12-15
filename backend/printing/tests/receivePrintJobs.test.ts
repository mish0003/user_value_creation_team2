import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database and fake partners, so the test needs no SQLite and no control tower.
const { create, count, updateMany, findUnique, update, savePrintStartedEvent, deliverNow } = vi.hoisted(() => ({
  create: vi.fn(),
  count: vi.fn(),
  updateMany: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn(),
  savePrintStartedEvent: vi.fn(),
  deliverNow: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => {
  const printJob = { create, count, updateMany, findUnique, update };
  // $transaction runs the callback with the same fake printJob, like a real transaction would
  return { prisma: { printJob, $transaction: async (callback: (tx: unknown) => unknown) => callback({ printJob }) } };
});
vi.mock('../src/services/partnerClients.js', () => ({ bookShipment: vi.fn() }));
// #288: the event is saved in the outbox (in the transaction) and sent after the commit
vi.mock('../src/services/controlTowerEvents.js', () => ({
  savePrintStartedEvent,
  savePrintedEvent: vi.fn(),
  savePrintBreakdownEvent: vi.fn(),
  savePrintRepairedEvent: vi.fn(),
}));
// true = the control tower has the event now
vi.mock('../src/services/OutboxService.js', () => ({ outboxService: { deliverNow } }));
const savedMessage = { id: 1, target: 'controltower', messageType: 'print_started', payload: '{}' };

import { PrintJobService, type NewPrintJob } from '../src/services/PrintJobService.js';

const service = new PrintJobService();

const newJob: NewPrintJob = {
  orderNumber: 'ORD-2026-000200',
  lineNumber: 1,
  sku: 'SKU02LW',
  productType: 'Mug',
  size: 'L',
  quantity: 2,
  photoUrl: null,
  text: null,
  recipientName: 'Fiona de Vries',
  street: 'Edisonweg',
  houseNumber: '4',
  postalCode: '4382 NW',
  city: 'Vlissingen',
  country: 'NL',
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe('createPrintJob', () => {
  it('stores a new print job that waits for the blanks', async () => {
    create.mockImplementation(async ({ data }) => ({ id: 7, ...data }));
    update.mockImplementation(async ({ data }) => ({ id: 7, ...newJob, status: 'waiting_for_blanks', ...data }));

    const job = await service.createPrintJob(newJob);

    expect(create).toHaveBeenCalledWith({
      data: { ...newJob, photoFileName: null, status: 'waiting_for_blanks', printNumber: expect.stringMatching(/^PENDING-/) },
    });
    expect(job.status).toBe('waiting_for_blanks');
  });

  it('stores which photo file was used, so a mix-up can be traced back (US-PR-10)', async () => {
    const jobWithPhoto = { ...newJob, photoUrl: 'http://webshop:3001/api/uploads/5bbb8629-1c2d-4e5f-8a9b-0c1d2e3f4a5b.jpg' };
    create.mockImplementation(async ({ data }) => ({ id: 7, ...data }));
    update.mockImplementation(async ({ data }) => ({ id: 7, ...jobWithPhoto, ...data }));

    await service.createPrintJob(jobWithPhoto);

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({ photoFileName: '5bbb8629-1c2d-4e5f-8a9b-0c1d2e3f4a5b.jpg' }),
    });
  });

  it('gives the new print job its print number, made from the id', async () => {
    create.mockImplementation(async ({ data }) => ({ id: 7, ...data }));
    update.mockImplementation(async ({ data }) => ({ id: 7, ...newJob, ...data }));

    const job = await service.createPrintJob(newJob);

    expect(update).toHaveBeenCalledWith({ where: { id: 7 }, data: { printNumber: 'PRN-000007' } });
    expect(job.printNumber).toBe('PRN-000007');
  });

  it('answers 409 DUPLICATE when the order line already has a print job', async () => {
    // Prisma throws P2002 when the unique rule (order_number + line_number) is broken
    create.mockRejectedValue(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));

    await expect(service.createPrintJob(newJob)).rejects.toMatchObject({ status: 409, code: 'DUPLICATE' });
  });
});

describe('markBlanksReady', () => {
  it('moves the jobs of the order from waiting_for_blanks to ready_to_print', async () => {
    count.mockResolvedValue(2);
    updateMany.mockResolvedValue({ count: 2 });

    const changed = await service.markBlanksReady('ORD-2026-000200');

    expect(updateMany).toHaveBeenCalledWith({
      where: { orderNumber: 'ORD-2026-000200', status: 'waiting_for_blanks' },
      data: { status: 'ready_to_print' },
    });
    expect(changed).toBe(2);
  });

  it('answers 404 NOT_FOUND when the order has no print jobs', async () => {
    count.mockResolvedValue(0);

    await expect(service.markBlanksReady('ORD-2026-000999')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(updateMany).not.toHaveBeenCalled();
  });
});

describe('startPrinting', () => {
  const readyJob = { id: 7, orderNumber: 'ORD-2026-000200', status: 'ready_to_print' };

  it('starts a ready job and tells the control tower', async () => {
    findUnique.mockResolvedValue(readyJob);
    update.mockResolvedValue({ ...readyJob, status: 'started' });
    savePrintStartedEvent.mockResolvedValue(savedMessage);
    deliverNow.mockResolvedValue(true);

    const result = await service.startPrinting(7);

    expect(update).toHaveBeenCalledWith({ where: { id: 7 }, data: { status: 'started' } });
    expect(savePrintStartedEvent).toHaveBeenCalledOnce();
    expect(deliverNow).toHaveBeenCalledWith(savedMessage); // sent after the commit (review #289)
    expect(result.controlTowerNotified).toBe(true);
  });

  it('does not start the job when the event cannot be saved (review #289)', async () => {
    findUnique.mockResolvedValue(readyJob);
    update.mockResolvedValue({ ...readyJob, status: 'started' });
    savePrintStartedEvent.mockRejectedValue(new Error('outbox insert failed'));

    await expect(service.startPrinting(7)).rejects.toThrow('outbox insert failed');
    expect(deliverNow).not.toHaveBeenCalled(); // the real rollback is tested in outboxTransaction.integration.test.ts
  });

  it('refuses a job whose blanks are not ready yet with 409 INVALID_STATUS', async () => {
    findUnique.mockResolvedValue({ ...readyJob, status: 'waiting_for_blanks' });

    await expect(service.startPrinting(7)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
    expect(update).not.toHaveBeenCalled();
  });

  it('keeps the job started and reports a warning when the control tower cannot be reached', async () => {
    findUnique.mockResolvedValue(readyJob);
    update.mockResolvedValue({ ...readyJob, status: 'started' });
    savePrintStartedEvent.mockResolvedValue(savedMessage);
    deliverNow.mockResolvedValue(false); // the outbox sends it again later

    const result = await service.startPrinting(7);

    expect(result.printJob.status).toBe('started');
    expect(result.controlTowerNotified).toBe(false);
  });
});
