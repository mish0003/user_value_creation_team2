import 'dotenv/config';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

const adapter = new PrismaBetterSqlite3({
  url: process.env.DATABASE_URL || 'file:./data/database.sqlite',
});
const prisma = new PrismaClient({ adapter });

const printAddress = JSON.stringify({
  recipient_name: 'PRINTZ Middelburg',
  street: 'Industrieweg',
  house_number: '12',
  postal_code: '4338 PR',
  city: 'Middelburg',
  country: 'NL',
});

const customerAddress = JSON.stringify({
  recipient_name: 'Fiona de Vries',
  street: 'Edisonweg',
  house_number: '4',
  postal_code: '4382 NW',
  city: 'Vlissingen',
  country: 'NL',
});

async function main() {
  console.log('Seeding DHL database...');

  await prisma.shipmentLog.deleteMany();
  await prisma.shipment.deleteMany();
  await prisma.dailyCapacity.deleteMany();

  await prisma.dailyCapacity.create({
    data: {
      capacityDate: '2026-11-28',
      maxSlots: 20,
      usedSlots: 3,
    },
  });

  await prisma.shipment.createMany({
    data: [
      {
        shipmentId: 'SHP-000301',
        orderNumber: 'ORD-2026-000101',
        leg: 'print_to_customer',
        productType: 'Mug',
        size: 'L',
        weightKg: 0.8,
        status: 'booked',
        pickupAddress: printAddress,
        deliveryAddress: customerAddress,
        eta: new Date('2026-12-01T16:00:00Z'),
        capacityDate: '2026-11-28',
      },
      {
        shipmentId: 'SHP-000302',
        orderNumber: 'ORD-2026-000102',
        leg: 'print_to_customer',
        productType: 'Mug',
        size: 'L',
        weightKg: 1.6,
        status: 'in_transit',
        pickupAddress: printAddress,
        deliveryAddress: customerAddress,
        eta: new Date('2026-12-01T16:00:00Z'),
        capacityDate: '2026-11-28',
      },
      {
        shipmentId: 'SHP-000303',
        orderNumber: 'ORD-2026-000103',
        leg: 'print_to_customer',
        productType: 'T-Shirt',
        size: 'M',
        weightKg: 0.4,
        status: 'delivered',
        pickupAddress: printAddress,
        deliveryAddress: customerAddress,
        eta: new Date('2026-11-30T14:00:00Z'),
        deliveredAt: new Date('2026-11-30T13:20:00Z'),
        capacityDate: '2026-11-28',
      },
    ],
  });

  console.log('Seeded 3 DHL shipments.');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
