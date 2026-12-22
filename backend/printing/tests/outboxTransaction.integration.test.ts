import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Review #289: a status change and its control tower event are saved in ONE transaction.
// This test uses a real, temporary SQLite database with all printing migrations. A trigger makes every
// insert into outbox_messages fail, like a full disk or a crash between the two writes. Then the status
// change must be rolled back too, so there is never a changed job without a queued event.

// No network: fake DHL and a fake control tower. They answer, unless a test makes DHL go down.
const { findCustomerShipment, postBooking } = vi.hoisted(() => ({ findCustomerShipment: vi.fn(), postBooking: vi.fn() }));
// The real bookingData is kept, so the booking saved in the outbox is the real one
vi.mock('../src/services/partnerClients.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/partnerClients.js')>()),
  postEnvelope: vi.fn(async () => null),
  findCustomerShipment,
  postBooking,
}));

let directory: string;
// Loaded after DATABASE_URL points to the temporary database
let prisma: typeof import('../src/lib/prisma.js').prisma;
let service: import('../src/services/PrintJobService.js').PrintJobService;
let outboxService: import('../src/services/OutboxService.js').OutboxService;

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'printing-outbox-'));
  const path = join(directory, 'printing.sqlite');
  const database = new Database(path);
  try {
    const migrations = new URL('../prisma/migrations/', import.meta.url);
    for (const name of readdirSync(migrations).sort()) {
      if (name !== 'migration_lock.toml') database.exec(readFileSync(new URL(`${name}/migration.sql`, migrations), 'utf8'));
    }
  } finally {
    database.close();
  }
  process.env.DATABASE_URL = `file:${path}`;
  ({ prisma } = await import('../src/lib/prisma.js'));
  const { PrintJobService } = await import('../src/services/PrintJobService.js');
  service = new PrintJobService();
  ({ outboxService } = await import('../src/services/OutboxService.js'));
});

beforeEach(async () => {
  await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS outbox_down');
  await prisma.outboxMessage.deleteMany();
  await prisma.printJob.deleteMany();
  // DHL is up: it has no shipment for the order yet, and books it
  findCustomerShipment.mockReset().mockResolvedValue({ shipmentId: null, error: null });
  postBooking.mockReset().mockResolvedValue({ shipmentId: 'SHP-000312', error: null });
});

afterAll(async () => {
  await prisma.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

// From now on, every insert into the outbox fails
async function breakTheOutbox() {
  await prisma.$executeRawUnsafe(
    "CREATE TRIGGER outbox_down BEFORE INSERT ON outbox_messages BEGIN SELECT RAISE(ABORT, 'outbox is down'); END",
  );
}

// One print job with the given status
async function createJob(status: string, extra: object = {}) {
  return prisma.printJob.create({
    data: {
      printNumber: `PRN-${Math.random()}`,
      orderNumber: 'ORD-2026-000300',
      lineNumber: 1,
      sku: 'SKU02LW',
      productType: 'Mug',
      size: 'L',
      quantity: 1,
      recipientName: 'Fiona de Vries',
      street: 'Edisonweg',
      houseNumber: '4',
      postalCode: '4382 NW',
      city: 'Vlissingen',
      country: 'NL',
      status,
      ...extra,
    },
  });
}

describe('Start printing', () => {
  it('saves the new status and the event together, and sends the event', async () => {
    const job = await createJob('ready_to_print');

    const result = await service.startPrinting(job.id);

    expect(result.controlTowerNotified).toBe(true);
    expect((await prisma.printJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('started');
    const [message] = await prisma.outboxMessage.findMany();
    expect(message).toMatchObject({ messageType: 'print_started', attempts: 1, claimedUntil: null });
    expect(message.sentAt).not.toBeNull();
  });

  it('does not start the job when the event cannot be saved, so the operator can simply try again', async () => {
    const job = await createJob('ready_to_print');
    await breakTheOutbox();

    await expect(service.startPrinting(job.id)).rejects.toThrow();

    expect((await prisma.printJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('ready_to_print');
    expect(await prisma.outboxMessage.count()).toBe(0);
  });
});

describe('Machine breakdown and repair', () => {
  it('does not save the breakdown when its event cannot be saved', async () => {
    const job = await createJob('started');
    await breakTheOutbox();

    await expect(service.reportBreakdown([job.id], new Date(Date.now() + 3_600_000))).rejects.toThrow();

    const unchanged = await prisma.printJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(unchanged).toMatchObject({ status: 'started', statusBeforeBreakdown: null, expectedRepairAt: null });
  });

  it('does not save the repair when its event cannot be saved', async () => {
    const job = await createJob('machine_breakdown', { statusBeforeBreakdown: 'started', expectedRepairAt: new Date() });
    await breakTheOutbox();

    await expect(service.reportRepaired([job.id])).rejects.toThrow();

    expect((await prisma.printJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('machine_breakdown');
  });
});

describe('Printed / ready to ship (S3-19: the DHL booking goes through the outbox)', () => {
  it('books DHL and then tells the control tower, and both messages are marked as sent', async () => {
    const job = await createJob('started');

    const result = await service.markPrinted(job.id);

    expect(result).toMatchObject({ dhlBooked: true, controlTowerNotified: true });
    expect((await prisma.printJob.findUniqueOrThrow({ where: { id: job.id } })).shipmentId).toBe('SHP-000312');
    const messages = await prisma.outboxMessage.findMany({ orderBy: { id: 'asc' } });
    expect(messages.map((message) => [message.target, message.messageType])).toEqual([
      ['dhl', 'create_booking'],
      ['controltower', 'printed'],
    ]);
    expect(messages.every((message) => message.sentAt !== null)).toBe(true);
  });

  it('does not save "printed" when the booking cannot be saved, so the operator can simply try again', async () => {
    const job = await createJob('started');
    await breakTheOutbox();

    await expect(service.markPrinted(job.id)).rejects.toThrow();

    // "printed" and the booking are saved together, so neither is saved
    expect((await prisma.printJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('started');
    expect(await prisma.outboxMessage.count()).toBe(0);
    expect(postBooking).not.toHaveBeenCalled();
  });

  it('keeps the booking when DHL is down; the retry books it later and tells the control tower once', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    const job = await createJob('started');
    findCustomerShipment.mockResolvedValue({ shipmentId: null, error: 'fetch failed' }); // DHL is down

    const result = await service.markPrinted(job.id);

    // The product is printed, the booking waits in the outbox, and the control tower hears nothing yet (BR4)
    expect(result).toMatchObject({ dhlBooked: false, controlTowerNotified: false });
    expect(await prisma.printJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: 'printed', shipmentId: null });
    const [waiting] = await prisma.outboxMessage.findMany();
    expect(waiting).toMatchObject({ target: 'dhl', sentAt: null, attempts: 1, lastError: 'fetch failed', claimedUntil: null });

    // DHL is back: the retry timer books it
    findCustomerShipment.mockResolvedValue({ shipmentId: null, error: null });
    await outboxService.deliverPending();
    // A second round finds nothing left to send
    await outboxService.deliverPending();

    expect((await prisma.printJob.findUniqueOrThrow({ where: { id: job.id } })).shipmentId).toBe('SHP-000312');
    expect(postBooking).toHaveBeenCalledOnce();
    const printed = await prisma.outboxMessage.findMany({ where: { messageType: 'printed' } });
    expect(printed).toHaveLength(1);
    expect(printed[0].sentAt).not.toBeNull();
    logger.mockRestore();
  });
});
