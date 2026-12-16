import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

const adapter = new PrismaBetterSqlite3({
  url: process.env.DATABASE_URL || 'file:./data/database.sqlite',
});
const prisma = new PrismaClient({ adapter });

// Default lead time: 3 weeks (HK-05). 2 or 3 weeks is still to be confirmed with Mike.
const LEAD_TIME_DAYS = 21;

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function main() {
  console.log('Seeding Hong Kong supplier database...');

  // Delete children before parents (foreign keys use RESTRICT)
  await prisma.shipmentLine.deleteMany();
  await prisma.shipment.deleteMany();
  await prisma.purchaseOrderLine.deleteMany();
  await prisma.purchaseOrder.deleteMany();
  await prisma.processedMessage.deleteMany();
  await prisma.setting.deleteMany();

  await prisma.setting.create({ data: { id: 1, leadTimeDays: LEAD_TIME_DAYS } });

  // Demo purchase orders (contracts.md, section 5.4: they may be seeded directly).
  // Do not change these PO numbers or lines: the warehouse uses the same ones for its goods receipts,
  // which close the low-stock alert in the control tower (US-CT-03).
  await prisma.purchaseOrder.create({
    data: {
      poNumber: 'PO-2026-000045',
      receivedAt: new Date('2026-11-27T02:00:00Z'),
      plannedDispatchDate: addDays('2026-11-27', LEAD_TIME_DAYS),
      lines: {
        create: [
          { lineNumber: 1, sku: 'SKU02LW', quantity: 200 },
          { lineNumber: 2, sku: 'SKU01SB', quantity: 100 },
        ],
      },
    },
  });

  await prisma.purchaseOrder.create({
    data: {
      poNumber: 'PO-2026-000046',
      receivedAt: new Date('2026-11-28T02:00:00Z'),
      plannedDispatchDate: addDays('2026-11-28', LEAD_TIME_DAYS),
      lines: { create: [{ lineNumber: 1, sku: 'SKU03MP', quantity: 150 }] },
    },
  });

  // One purchase order that is already dispatched, so the list shows both statuses
  const dispatched = await prisma.purchaseOrder.create({
    data: {
      poNumber: 'PO-2026-000044',
      status: 'dispatched',
      receivedAt: new Date('2026-11-02T02:00:00Z'),
      plannedDispatchDate: addDays('2026-11-02', LEAD_TIME_DAYS),
      lines: { create: [{ lineNumber: 1, sku: 'SKU02LW', quantity: 300 }] },
    },
    include: { lines: true },
  });

  await prisma.shipment.create({
    data: {
      asnNumber: 'ASN-000044',
      purchaseOrderId: dispatched.id,
      eta: '2026-12-08',
      dispatchedAt: new Date('2026-11-23T09:00:00Z'),
      poDispatchedMessageId: randomUUID(),
      poDispatchedSentAt: new Date('2026-11-23T09:00:01Z'),
      lines: { create: [{ purchaseOrderLineId: dispatched.lines[0].id, quantity: 300 }] },
    },
  });

  console.log('Seeded 3 purchase orders and 1 shipment.');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
