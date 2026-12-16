import { prisma } from '../lib/prisma.js';
import { DEFAULT_LEAD_TIME_DAYS } from '../lib/purchaseOrders.js';

// The lead time as the settings page shows it
export interface LeadTimeSetting {
  leadTimeDays: number;
  // When the supplier last changed it; null while the default is used
  updatedAt: Date | null;
}

// The replenishment lead time (US-HK-08). It is one row in the settings table (id 1), which
// receivePurchaseOrder and dispatch (US-HK-07) read. Without a row the default of 21 days (3 weeks, HK-05) is used.
export class SettingsService {
  async getLeadTime(): Promise<LeadTimeSetting> {
    const setting = await prisma.setting.findUnique({ where: { id: 1 } });
    return setting
      ? { leadTimeDays: setting.leadTimeDays, updatedAt: setting.updatedAt }
      : { leadTimeDays: DEFAULT_LEAD_TIME_DAYS, updatedAt: null };
  }

  // Purchase orders received after the change get the new lead time for their planned dispatch date, and every
  // dispatch after the change uses it for the ETA, also of purchase orders that were already waiting (US-HK-07).
  // Planned dispatch dates and ETAs that were already sent to the warehouse stay the same.
  async setLeadTime(leadTimeDays: number): Promise<LeadTimeSetting> {
    const setting = await prisma.setting.upsert({
      where: { id: 1 },
      update: { leadTimeDays },
      create: { id: 1, leadTimeDays },
    });
    return { leadTimeDays: setting.leadTimeDays, updatedAt: setting.updatedAt };
  }
}
