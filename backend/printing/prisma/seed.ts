import 'dotenv/config';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { toPrintNumber } from '../src/lib/printNumber.js';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

const adapter = new PrismaBetterSqlite3({
  url: process.env.DATABASE_URL || 'file:./data/database.sqlite',
});
const prisma = new PrismaClient({ adapter });

// One demo address, so every print job has a complete delivery address for the DHL booking
const demoAddress = {
  recipientName: 'Fiona de Vries',
  street: 'Edisonweg',
  houseNumber: '4',
  postalCode: '4382 NW',
  city: 'Vlissingen',
  country: 'NL',
};

async function main() {
  console.log('Starting database seed...');

  // Start from an empty table, so the demo data is the same on every run
  await prisma.printJob.deleteMany();

  const demoJobs = [
    {
      orderNumber: 'ORD-2026-000101',
      lineNumber: 1,
      sku: 'SKU02LW',
      productType: 'Mug',
      size: 'L',
      quantity: 2,
      photoUrl: 'http://webshop:3001/api/uploads/ORD-2026-000101-1.jpg',
      text: 'Happy birthday Mia!',
      status: 'waiting_for_blanks',
      ...demoAddress,
    },
    {
      orderNumber: 'ORD-2026-000102',
      lineNumber: 1,
      sku: 'SKU02LW',
      productType: 'Mug',
      size: 'L',
      quantity: 5,
      photoUrl: null,
      text: 'Team GIFTS-4-U',
      status: 'ready_to_print',
      ...demoAddress,
    },
    {
      orderNumber: 'ORD-2026-000102',
      lineNumber: 2,
      sku: 'SKU02LW',
      productType: 'Mug',
      size: 'L',
      quantity: 1,
      photoUrl: null,
      text: null,
      status: 'started',
      ...demoAddress,
    },
  ];

  // Same as in PrintJobService: save the job, then give it its print number made from the id
  for (const job of demoJobs) {
    const created = await prisma.printJob.create({ data: { ...job, printNumber: `PENDING-${job.orderNumber}-${job.lineNumber}` } });
    await prisma.printJob.update({ where: { id: created.id }, data: { printNumber: toPrintNumber(created.id) } });
  }

  console.log('Database seeded successfully.');
  console.log('Created 3 print jobs.');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
