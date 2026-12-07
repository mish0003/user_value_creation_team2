import { Router } from 'express';
import { ManagementService } from '../services/ManagementService.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
export const managementRouter = Router();
managementRouter.get('/kpis', asyncHandler(async (req, res) => {
    if (req.query.role !== 'supervisor') {
        res.status(403).json({ meta: createMeta('error'), error: { code: 'FORBIDDEN', message: 'Select the Supervisor role to view management KPIs', details: [] } });
        return;
    }
    res.json({ meta: createMeta('weekly_kpis'), data: await new ManagementService().getKpis() });
}));
