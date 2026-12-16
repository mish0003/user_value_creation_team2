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
  // Alerts, movements, purchase order lines and reservations first, because they point to inventory.
  // No low-stock alert is seeded: SKU03MP starts below its reorder point, so its first stock check opens one.
  await prisma.outboxMessage.deleteMany(); // messages about the old demo data must not be sent after a reseed
  await prisma.warehouseAlert.deleteMany();
  await prisma.stockMovement.deleteMany();
  await prisma.replenishmentOrderLine.deleteMany();
  await prisma.replenishmentOrder.deleteMany();
  await prisma.reservation.deleteMany();
  await prisma.inventory.deleteMany();

  // SKU code: 2-digit product + size letter + colour letter (client brief), e.g. SKU02LW = Mug, large, white.
  // SKU02LW and SKU01MW are the SKUs ordered in the web shop seed (ORD-2026-000101..103).
  // All four are on the client's fixed product list, so the web shop shows them (WH-13).
  // In transit and Hong Kong match the open purchase orders below (the same ones as in the Hong Kong seed).
  await prisma.inventory.createMany({
    data: [
      {
        sku: 'SKU01SB',
        productName: 'Stuffed animal',
        size: 'S',
        colour: 'Brown',
        unitPriceCents: 1495,
        weightGrams: 250,
        onProductList: true,
        quantityOnHand: 30,
        quantityHongKong: 100, // PO-2026-000045
        reorderPoint: 10,
        reorderQuantity: 100,
      },
      {
        sku: 'SKU01MW',
        productName: 'Stuffed animal',
        size: 'M',
        colour: 'White',
        unitPriceCents: 1995,
        weightGrams: 400,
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
        weightGrams: 450,
        onProductList: true,
        quantityOnHand: 40,
        quantityReserved: 2,
        quantityInTransit: 300, // PO-2026-000044, dispatched
        quantityHongKong: 200, // PO-2026-000045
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
        weightGrams: 200,
        onProductList: true,
        quantityOnHand: 8,
        quantityHongKong: 150, // PO-2026-000046
        reorderPoint: 15,
        reorderQuantity: 50,
      },
    ],
  });

  const mug = await prisma.inventory.findUniqueOrThrow({ where: { sku: 'SKU02LW' } });
  const stuffedAnimal = await prisma.inventory.findUniqueOrThrow({ where: { sku: 'SKU01MW' } });
  const smallStuffedAnimal = await prisma.inventory.findUniqueOrThrow({ where: { sku: 'SKU01SB' } });
  const tShirt = await prisma.inventory.findUniqueOrThrow({ where: { sku: 'SKU03MP' } });

  // Open purchase orders to Hong Kong, ready for the goods receipt (US-WH-09).
  // Do not change these PO numbers or lines: Hong Kong seeds the same ones, and the control tower
  // closes its low-stock alert when the goods_received for that SKU arrives (US-CT-03).
  // - PO-2026-000044: dispatched by Hong Kong, so the 300 mugs are in transit
  // - PO-2026-000045 and -000046: sent to the supplier, so the stock is still in Hong Kong
  await prisma.replenishmentOrder.create({
    data: {
      poNumber: 'PO-2026-000044',
      triggerType: 'AUTO_ROP',
      status: 'IN_TRANSIT',
      createdAt: new Date('2026-11-02T02:00:00Z'),
      expectedDelivery: '2026-12-08',
      lines: { create: [{ lineNumber: 1, stockId: mug.id, requestedQuantity: 300 }] },
    },
  });
  await prisma.replenishmentOrder.create({
    data: {
      poNumber: 'PO-2026-000045',
      triggerType: 'AUTO_ROP',
      status: 'SENT_TO_SUPPLIER',
      createdAt: new Date('2026-11-27T02:00:00Z'),
      lines: {
        create: [
          { lineNumber: 1, stockId: mug.id, requestedQuantity: 200 },
          { lineNumber: 2, stockId: smallStuffedAnimal.id, requestedQuantity: 100 },
        ],
      },
    },
  });
  await prisma.replenishmentOrder.create({
    data: {
      poNumber: 'PO-2026-000046',
      triggerType: 'AUTO_ROP',
      status: 'SENT_TO_SUPPLIER',
      createdAt: new Date('2026-11-28T02:00:00Z'),
      lines: { create: [{ lineNumber: 1, stockId: tShirt.id, requestedQuantity: 150 }] },
    },
  });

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
  console.log('Created 4 products, 4 reservations, 3 stock movements and 3 purchase orders.');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
