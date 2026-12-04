import { describe, it, expect } from 'vitest';
import { stockTasks, priority, type TaskCandidate } from '../src/services/TaskService.js';
const task = (type: string, urgency: string, id: string): TaskCandidate => ({ task_id: id, reference: id, customer_type: type, urgency, issue: 'issue', next_action: 'action', responsible_party: 'Warehouse' });
describe('task priority', () => {
    it('sorts urgency first and B2B first only within equal urgency', () => expect([task('B2B', 'Low', 'a'), task('B2C', 'High', 'b'), task('B2C', 'Medium', 'c'), task('B2B', 'Medium', 'd')].sort(priority).map(t => t.task_id)).toEqual(['b', 'd', 'c', 'a']));
    it('does not close a rejected-demand task for an unrelated SKU', () => { const events = [{ id: 1, messageId: 'one', messageType: 'rejected_demand', sentAt: new Date('2026-12-01'), envelope: JSON.stringify({ data: { customer_type: 'B2C', lines: [{ sku: 'A', requested: 3, available: 0 }] } }) }, { id: 2, messageId: 'two', messageType: 'goods_received', sentAt: new Date('2026-12-02'), envelope: JSON.stringify({ data: { lines: [{ sku: 'B' }] } }) }]; expect(stockTasks(events)).toHaveLength(1); });
});
