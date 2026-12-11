import { Router } from 'express';
import { z } from 'zod';
import { settingsService } from '../services/index.js';
import type { LeadTimeSetting } from '../services/SettingsService.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { DEFAULT_LEAD_TIME_DAYS } from '../lib/purchaseOrders.js';
import { MAX_LEAD_TIME_DAYS, MIN_LEAD_TIME_DAYS } from '../lib/settings.js';

// The supplier's settings for our own page (contracts.md, section 5: services add their own frontend endpoints)
export const settingsRouter = Router();

const leadTimeSchema = z.object({
  lead_time_days: z
    .number({ invalid_type_error: 'lead_time_days must be a whole number of days' })
    .int('lead_time_days must be a whole number of days')
    .min(MIN_LEAD_TIME_DAYS, `lead_time_days must be at least ${MIN_LEAD_TIME_DAYS}`)
    .max(MAX_LEAD_TIME_DAYS, `lead_time_days must be at most ${MAX_LEAD_TIME_DAYS}`),
});

function settingsAnswer(setting: LeadTimeSetting) {
  return {
    meta: createMeta('settings'),
    data: {
      lead_time_days: setting.leadTimeDays,
      default_lead_time_days: DEFAULT_LEAD_TIME_DAYS,
      updated_at: setting.updatedAt?.toISOString() ?? null,
    },
  };
}

// GET /api/settings – the current replenishment lead time (US-HK-08)
settingsRouter.get('/', asyncHandler(async (_req, res) => {
  res.json(settingsAnswer(await settingsService.getLeadTime()));
}));

// PUT /api/settings – change the lead time. Body: { "lead_time_days": 14 }
settingsRouter.put('/', asyncHandler(async (req, res) => {
  const body = leadTimeSchema.parse(req.body ?? {});
  res.json(settingsAnswer(await settingsService.setLeadTime(body.lead_time_days)));
}));
