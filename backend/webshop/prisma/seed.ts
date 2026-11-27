import 'dotenv/config';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { calculatePromisedDeliveryDate } from '../src/lib/deliveryDate.js';

const adapter = new PrismaBetterSqlite3({
  url: process.env.DATABASE_URL || 'file:./data/database.sqlite',
});
const prisma = new PrismaClient({ adapter });

// The same demo address as in the printing and DHL seeds, so the three services show matching data
const demoAddress = {
  recipientName: 'Fiona de Vries',
  street: 'Edisonweg',
  houseNumber: '4',
  postalCode: '4382 NW',
  city: 'Vlissingen',
  country: 'NL',
};

// Login is not built yet, so the demo users get a placeholder instead of a real password hash
const NO_PASSWORD = 'not-set';

async function main() {
  console.log('Starting database seed...');

  // Start from empty tables, so the demo data is the same on every run (children first)
  await prisma.outboxMessage.deleteMany();
  await prisma.return.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.user.deleteMany();

  const fiona = await prisma.user.create({
    data: {
      email: 'fiona@example.com',
      passwordHash: NO_PASSWORD,
      firstName: 'Fiona',
      lastName: 'de Vries',
      accountType: 'personal',
    },
  });

  const company = await prisma.user.create({
    data: {
      email: 'orders@zeelandevents.example',
      passwordHash: NO_PASSWORD,
      firstName: 'Jan',
      lastName: 'Bakker',
      accountType: 'business',
      companyName: 'Zeeland Events',
    },
  });

  // Order numbers ORD-2026-000101..103 match the print jobs and shipments in the other seeds
  const orderedAt = new Date('2026-11-25T10:00:00Z');
  const promisedDeliveryDate = calculatePromisedDeliveryDate(orderedAt);

  await prisma.order.create({
    data: {
      orderNumber: 'ORD-2026-000101',
      userId: fiona.id,
      customerType: 'B2C',
      ...demoAddress,
      requiredDeliveryDate: promisedDeliveryDate,
      promisedDeliveryDate,
      createdAt: orderedAt,
      items: {
        create: [
          {
            lineNumber: 1,
            sku: 'SKU02LW',
            quantity: 2,
            unitPriceCents: 1295,
            photoPath: 'uploads/ORD-2026-000101-1.jpg',
            personalisationText: 'Happy birthday Mia!',
          },
        ],
      },
    },
  });

  // A B2B order: "apply to all" copies the same text to every line (ERD notes)
  await prisma.order.create({
    data: {
      orderNumber: 'ORD-2026-000102',
      userId: company.id,
      customerType: 'B2B',
      ...demoAddress,
      requiredDeliveryDate: '2026-12-10',
      promisedDeliveryDate,
      createdAt: orderedAt,
      items: {
        create: [
          { lineNumber: 1, sku: 'SKU02LW', quantity: 5, unitPriceCents: 1295, personalisationText: 'Team GIFTS-4-U' },
          { lineNumber: 2, sku: 'SKU02LW', quantity: 1, unitPriceCents: 1295 },
        ],
      },
    },
  });

  await prisma.order.create({
    data: {
      orderNumber: 'ORD-2026-000103',
      userId: fiona.id,
      customerType: 'B2C',
      ...demoAddress,
      requiredDeliveryDate: promisedDeliveryDate,
      promisedDeliveryDate,
      createdAt: orderedAt,
      items: {
        create: [{ lineNumber: 1, sku: 'SKU01MW', quantity: 1, unitPriceCents: 1995 }],
      },
    },
  });

  console.log('Database seeded successfully.');
  console.log('Created 2 users and 3 orders.');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
