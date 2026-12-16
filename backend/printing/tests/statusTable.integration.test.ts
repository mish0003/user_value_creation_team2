import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '../src/generated/prisma/client.js';

// A real, temporary SQLite database with all printing migrations, so we test what the database itself enforces
let directory: string;
let prisma: PrismaClient;

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'printing-status-'));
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
  prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${path}` }) });
});

beforeEach(async () => {
  await prisma.printJob.deleteMany();
});

afterAll(async () => {
  await prisma.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

// A complete print job; status and printNumber are set per test
const job = {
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
};

describe('print_job_statuses table', () => {
  it('contains the 5 allowed statuses in their normal order', async () => {
    const statuses = await prisma.printJobStatus.findMany({ orderBy: { sortOrder: 'asc' } });

    expect(statuses.map((status) => status.code)).toEqual([
      'waiting_for_blanks',
      'ready_to_print',
      'started',
      'printed',
      'machine_breakdown',
    ]);
  });

  it('accepts a print job with an allowed status', async () => {
    const created = await prisma.printJob.create({ data: { ...job, status: 'ready_to_print', printNumber: 'PRN-000001' } });

    expect(created.status).toBe('ready_to_print');
  });

  it('refuses a print job with an unknown status (foreign key)', async () => {
    // P2003 is Prisma's error code for a foreign key violation
    await expect(
      prisma.printJob.create({ data: { ...job, status: 'prnted', printNumber: 'PRN-000001' } }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });
});

describe('status_before_breakdown (US-PR-07)', () => {
  it('stores the status a job had before a breakdown', async () => {
    const created = await prisma.printJob.create({
      data: { ...job, status: 'machine_breakdown', statusBeforeBreakdown: 'started', printNumber: 'PRN-000001' },
    });

    expect(created.statusBeforeBreakdown).toBe('started');
  });

  it('also refuses an unknown status (foreign key)', async () => {
    await expect(
      prisma.printJob.create({ data: { ...job, statusBeforeBreakdown: 'prnted', printNumber: 'PRN-000001' } }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });
});

describe('print_number', () => {
  it('must be unique', async () => {
    await prisma.printJob.create({ data: { ...job, printNumber: 'PRN-000001' } });

    // P2002 is Prisma's error code for a unique rule violation
    await expect(
      prisma.printJob.create({ data: { ...job, lineNumber: 2, printNumber: 'PRN-000001' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });
});
