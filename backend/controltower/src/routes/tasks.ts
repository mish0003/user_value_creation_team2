import { Router } from 'express';
import { z } from 'zod';
import { TaskService, TaskDecisionError } from '../services/TaskService.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
export const tasksRouter = Router();
const service = new TaskService();
const decision = z.object({ action: z.enum(['accept', 'defer']), operator: z.string().trim().min(1).max(100), revision: z.number().int().nonnegative(), review_at: z.string().datetime({ offset: true }).optional(), reason: z.string().trim().min(1).max(1000).optional() }).superRefine((data, ctx) => {
    if (data.action === 'defer' && (!data.review_at || !data.reason))
        ctx.addIssue({ code: 'custom', path: ['review_at'], message: 'A review time and reason are required to defer a task' });
});
tasksRouter.get('/', asyncHandler(async (_req, res) => { res.json({ meta: createMeta('task_list'), data: { tasks: await service.list() } }); }));
tasksRouter.post('/:taskId/decision', asyncHandler(async (req, res) => {
    try {
        const result = await service.decide(String(req.params.taskId), decision.parse(req.body));
        res.json({ meta: createMeta('task_decision'), data: { task_id: result.taskId, state: result.state, assignee: result.assignee, review_at: result.reviewAt?.toISOString() ?? null, revision: result.revision } });
    }
    catch (error) {
        if (error instanceof TaskDecisionError) {
            res.status(error.status).json({ meta: createMeta('error'), error: { code: error.status === 409 ? 'CONFLICT' : error.status === 404 ? 'NOT_FOUND' : 'VALIDATION_ERROR', message: error.message, details: [] } });
            return;
        }
        throw error;
    }
}));
