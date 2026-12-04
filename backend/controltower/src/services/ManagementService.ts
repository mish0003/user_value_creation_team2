import { prisma } from '../lib/prisma.js';
import { weeklyKpis } from '../lib/weeklyKpis.js';
export class ManagementService {
    async getKpis() { const [orders, events] = await Promise.all([prisma.order.findMany(), prisma.event.findMany({ orderBy: [{ sentAt: 'asc' }, { id: 'asc' }] })]); return weeklyKpis(orders, events); }
}
