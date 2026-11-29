import 'dotenv/config';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

const adapter = new PrismaBetterSqlite3({
  url: process.env.DATABASE_URL || 'file:./data/database.sqlite',
});
const prisma = new PrismaClient({ adapter });

async function main() {
  console.log('Starting database seed...');

  // Start from an empty table, so the demo data is the same on every run
  await prisma.inventory.deleteMany();

  // SKU code: 2-digit product + size letter + colour letter (client brief), e.g. SKU02LW = Mug, large, white.
  // SKU02LW and SKU01MW are the SKUs ordered in the web shop seed (ORD-2026-000101..103).
  await prisma.inventory.createMany({
    data: [
      {
        sku: 'SKU01SB',
        productName: 'Stuffed animal',
        size: 'S',
        colour: 'Brown',
        unitPriceCents: 1495,
        quantityOnHand: 30,
        reorderPoint: 10,
        reorderQuantity: 100,
      },
      {
        sku: 'SKU01MW',
        productName: 'Stuffed animal',
        size: 'M',
        colour: 'White',
        unitPriceCents: 1995,
        quantityOnHand: 25,
        reorderPoint: 10,
        reorderQuantity: 100,
      },
      {
        sku: 'SKU02LW',
        productName: 'Mug',
        size: 'L',
        colour: 'White',
        unitPriceCents: 1295,
        quantityOnHand: 40,
        quantityHongKong: 200,
        reorderPoint: 20,
        reorderQuantity: 200,
      },
      {
        // Below its re-order point on purpose, for the low-stock demo
        sku: 'SKU03MP',
        productName: 'T-shirt',
        size: 'M',
        colour: 'Pink',
        unitPriceCents: 1795,
        quantityOnHand: 8,
        quantityInTransit: 50,
        reorderPoint: 15,
        reorderQuantity: 50,
      },
    ],
  });

  console.log('Database seeded successfully.');
  console.log('Created 4 products.');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
