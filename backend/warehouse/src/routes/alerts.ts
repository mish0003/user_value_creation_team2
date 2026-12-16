import { Router } from 'express';
import { z } from 'zod';
import { stockAlertService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import type { AlertSummary } from '../types/index.js';

export const alertsRouter = Router();

// ?open=true shows only the alerts that are not resolved yet
const alertsQuerySchema = z.object({
  open: z.enum(['true', 'false']).optional(),
});

// Turns a database row into JSON fields (snake_case, ISO dates)
function toAlertSummary(row: {
  id: number;
  alertType: string;
  severity: string;
  message: string;
  isResolved: boolean;
  createdAt: Date;
  stock: { sku: string } | null;
}): AlertSummary {
  return {
    alert_id: row.id,
    sku: row.stock?.sku ?? null,
    alert_type: row.alertType,
    severity: row.severity,
    message: row.message,
    is_resolved: row.isResolved,
    created_at: row.createdAt.toISOString(),
  };
}

// GET /api/alerts?open=true – warehouse alerts, newest first (US-WH-07).
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
alertsRouter.get('/', asyncHandler(async (req, res) => {
  const query = alertsQuerySchema.parse(req.query);

  const alerts = await stockAlertService.getAlerts(query.open === 'true');

  res.json({
    meta: createMeta('alert_list'),
    data: { alerts: alerts.map(toAlertSummary) },
  });
}));
