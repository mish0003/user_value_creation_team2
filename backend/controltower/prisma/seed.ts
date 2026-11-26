import 'dotenv/config';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

const adapter = new PrismaBetterSqlite3({
  url: process.env.DATABASE_URL || 'file:./data/database.sqlite',
});
const prisma = new PrismaClient({ adapter });

async function main() {
  // Existing orders keep their partner-provided state when the demo seed is rerun.
  await prisma.order.upsert({
    where: { orderNumber: 'ORD-2026-000123' },
    update: {},
    create: {
      orderNumber: 'ORD-2026-000123',
      customerType: 'B2C',
      status: 'received_reserved',
      openExceptions: '[]',
      promisedDeliveryDate: '2026-11-30',
      lastUpdateAt: new Date('2026-11-26T12:00:00Z'),
      responsiblePartner: 'warehouse',
    },
  });
  console.log('Control Tower demo order is available.');
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
