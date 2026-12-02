import 'dotenv/config';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

const adapter = new PrismaBetterSqlite3({
  url: process.env.DATABASE_URL || 'file:./data/database.sqlite',
});
const prisma = new PrismaClient({ adapter });

async function main() {
  console.log('Starting database seed...');

  // Start from empty tables, so the demo data is the same on every run.
  // Alerts, movements and reservations first, because they point to inventory.
  // No low-stock alert is seeded: SKU03MP starts below its reorder point, so its first stock check opens one.
  await prisma.warehouseAlert.deleteMany();
  await prisma.stockMovement.deleteMany();
  await prisma.reservation.deleteMany();
  await prisma.inventory.deleteMany();

  // SKU code: 2-digit product + size letter + colour letter (client brief), e.g. SKU02LW = Mug, large, white.
  // SKU02LW and SKU01MW are the SKUs ordered in the web shop seed (ORD-2026-000101..103).
  // All four are on the client's fixed product list, so the web shop shows them (WH-13).
  await prisma.inventory.createMany({
    data: [
      {
        sku: 'SKU01SB',
        productName: 'Stuffed animal',
        size: 'S',
        colour: 'Brown',
        unitPriceCents: 1495,
        onProductList: true,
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
        onProductList: true,
        quantityOnHand: 25,
        reorderPoint: 10,
        reorderQuantity: 100,
      },
      {
        // 2 of the 40 mugs are reserved for ORD-2026-000101, so 38 are available
        sku: 'SKU02LW',
        productName: 'Mug',
        size: 'L',
        colour: 'White',
        unitPriceCents: 1295,
        onProductList: true,
        quantityOnHand: 40,
        quantityReserved: 2,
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
        onProductList: true,
        quantityOnHand: 8,
        quantityInTransit: 50,
        reorderPoint: 15,
        reorderQuantity: 50,
      },
    ],
  });

  const mug = await prisma.inventory.findUniqueOrThrow({ where: { sku: 'SKU02LW' } });
  const stuffedAnimal = await prisma.inventory.findUniqueOrThrow({ where: { sku: 'SKU01MW' } });

  // Reservations for the orders in the web shop, printing and DHL seeds:
  // - ORD-2026-000101: printing waits for the blanks -> still reserved, ready for the 'Sent to print' button
  // - ORD-2026-000102: printing already has the blanks -> picked
  // - ORD-2026-000103: already delivered by DHL -> picked
  await prisma.reservation.createMany({
    data: [
      { reservationRef: 'RES-000001', orderNumber: 'ORD-2026-000101', lineNumber: 1, stockId: mug.id, quantity: 2, status: 'reserved' },
      { reservationRef: 'RES-000002', orderNumber: 'ORD-2026-000102', lineNumber: 1, stockId: mug.id, quantity: 5, status: 'picked' },
      { reservationRef: 'RES-000003', orderNumber: 'ORD-2026-000102', lineNumber: 2, stockId: mug.id, quantity: 1, status: 'picked' },
      { reservationRef: 'RES-000004', orderNumber: 'ORD-2026-000103', lineNumber: 1, stockId: stuffedAnimal.id, quantity: 1, status: 'picked' },
    ],
  });

  // Picked blanks left the warehouse: one SHIPMENT movement per picked line.
  // The quantities on hand above are already after these movements.
  await prisma.stockMovement.createMany({
    data: [
      { stockId: mug.id, movementType: 'SHIPMENT', quantityChange: -5, orderNumber: 'ORD-2026-000102', operatorId: 'Seed' },
      { stockId: mug.id, movementType: 'SHIPMENT', quantityChange: -1, orderNumber: 'ORD-2026-000102', operatorId: 'Seed' },
      { stockId: stuffedAnimal.id, movementType: 'SHIPMENT', quantityChange: -1, orderNumber: 'ORD-2026-000103', operatorId: 'Seed' },
    ],
  });

  console.log('Database seeded successfully.');
  console.log('Created 4 products, 4 reservations and 3 stock movements.');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
