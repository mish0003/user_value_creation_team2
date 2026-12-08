import { prisma } from '../lib/prisma.js';
export interface TaskCandidate {
    task_id: string;
    reference: string;
    customer_type: string | null;
    urgency: string;
    issue: string;
    next_action: string;
    responsible_party: string;
}
export const urgencyRank: Record<string, number> = { High: 0, Medium: 1, Low: 2 };
export function priority(a: TaskCandidate, b: TaskCandidate) {
    return (urgencyRank[a.urgency] ?? 3) - (urgencyRank[b.urgency] ?? 3) || Number(b.customer_type === 'B2B') - Number(a.customer_type === 'B2B') || a.task_id.localeCompare(b.task_id);
}
type Message = {
    id: number;
    messageId: string;
    messageType: string;
    sentAt: Date;
    envelope: string;
};
export function stockTasks(messages: Message[]): TaskCandidate[] {
    const events = messages.map(row => ({ ...row, data: (JSON.parse(row.envelope) as {
            data: Record<string, unknown>;
        }).data }));
    const receipts = events.filter(e => e.messageType === 'goods_received');
    const tasks: TaskCandidate[] = [];
    for (const event of events.filter(e => e.messageType === 'rejected_demand' || e.messageType === 'low_stock')) {
        const lines = event.messageType === 'low_stock' ? [event.data] : event.data.lines as Record<string, unknown>[];
        for (const line of lines) {
            const sku = String(line.sku);
            if (receipts.some(e => e.sentAt >= event.sentAt && (e.data.lines as {
                sku: string;
            }[]).some(l => l.sku === sku)))
                continue;
            if (event.messageType === 'low_stock' && events.some(e => e.messageType === 'low_stock' && e.data.sku === sku && e.sentAt > event.sentAt))
                continue;
            const rejected = event.messageType === 'rejected_demand';
            const available = Number(rejected ? line.available : line.available_quantity);
            const quantity = rejected ? Math.max(0, Number(line.requested) - available) : Number(line.reorder_quantity) || null;
            tasks.push({ task_id: `${event.messageId}:${sku}`, reference: sku, customer_type: rejected ? String(event.data.customer_type) : null,
                urgency: available === 0 ? 'High' : 'Medium', issue: rejected ? `Rejected demand: ${sku}, requested ${line.requested}, available ${available}` : `Low stock: ${sku}, ${available} available`,
                next_action: quantity ? (rejected ? `Reorder task: discuss the ${quantity}-unit shortfall of ${sku} with the warehouse` : `Reorder task: arrange ${quantity} × ${sku} with the warehouse`) : `Reorder task: confirm the replenishment quantity for ${sku}`,
                responsible_party: 'Warehouse' });
        }
    }
    return tasks.sort(priority);
}
export class TaskDecisionError extends Error {
    constructor(public status: number, message: string) { super(message); }
}
export class TaskService {
    async candidates(now = new Date()) {
        const [events, orders] = await Promise.all([
            prisma.event.findMany({ orderBy: [{ sentAt: 'desc' }, { id: 'desc' }] }),
            prisma.order.findMany({ where: { openExceptions: { not: '[]' } } })
        ]);
        const tasks = stockTasks(events);
        const opening: Record<string, string> = { failed_delivery: 'delivery_failed', print_breakdown: 'print_breakdown', carrier_capacity_shortage: 'capacity_shortage', in_customs: 'customs_hold' };
        for (const order of orders)
            for (const type of JSON.parse(order.openExceptions) as string[]) {
                const event = events.find(e => e.messageType === (opening[type] ?? type) && e.orderNumbers.includes(`"${order.orderNumber}"`));
                const label = type.replaceAll('_', ' ');
                const transit = events.find(e => e.messageType === 'in_transit' && e.orderNumbers.includes(`"${order.orderNumber}"`));
                const eta = transit ? (JSON.parse(transit.envelope) as {
                    data: {
                        eta?: string;
                    };
                }).data.eta : null;
                const today = now.toISOString().slice(0, 10);
                const reference = eta && eta.slice(0, 10) > today ? eta.slice(0, 10) : today;
                const delay = Math.floor((Date.parse(reference) - Date.parse(order.promisedDeliveryDate)) / 86400000);
                const urgency = delay > 2 ? 'High' : delay > 0 ? 'Medium' : 'Low';
                tasks.push({ task_id: `order:${order.orderNumber}:${type}:${event?.messageId ?? 'current'}`, reference: order.orderNumber, customer_type: order.customerType, urgency,
                    issue: label, next_action: type === 'in_customs' ? 'Contact the Hong Kong supplier about the customs release' : type === 'print_breakdown' ? 'Contact printing to confirm repair and recovery' : type === 'failed_delivery' ? 'Contact DHL and the customer before the next attempt' : type === 'carrier_capacity_shortage' || type === 'shipment_unknown' ? 'Contact DHL to confirm transport recovery' : `Contact ${order.responsiblePartner ?? 'the responsible partner'} to resolve ${label}`,
                    responsible_party: type === 'in_customs' ? 'Hong Kong supplier' : type === 'print_breakdown' ? 'Printing' : type === 'failed_delivery' || type === 'carrier_capacity_shortage' || type === 'shipment_unknown' ? 'DHL' : order.responsiblePartner ?? 'Operations coordinator' });
            }
        return tasks.sort(priority);
    }
    async list(now = new Date()) {
        const [tasks, decisions] = await Promise.all([this.candidates(now), prisma.taskDecision.findMany()]);
        return tasks.map(task => {
            const decision = decisions.find(d => d.taskId === task.task_id);
            const due = decision?.state === 'deferred' && decision.reviewAt !== null && decision.reviewAt <= now;
            return { ...task, state: due ? 'open' : decision?.state ?? 'open', assignee: decision?.assignee ?? null,
                review_at: decision?.reviewAt?.toISOString() ?? null, reason: decision?.reason ?? null, revision: decision?.revision ?? 0 };
        }).filter(task => task.state !== 'deferred').sort(priority);
    }
    async decide(id: string, input: {
        action: 'accept' | 'defer';
        operator: string;
        revision: number;
        review_at?: string;
        reason?: string;
    }, now = new Date()) {
        if (!(await this.candidates(now)).some(t => t.task_id === id))
            throw new TaskDecisionError(404, 'Task is resolved or no longer available');
        const existing = await prisma.taskDecision.findUnique({ where: { taskId: id } });
        if ((existing?.revision ?? 0) !== input.revision)
            throw new TaskDecisionError(409, 'Task changed; refresh before deciding');
        if (existing?.state === 'accepted' && existing.assignee !== input.operator)
            throw new TaskDecisionError(409, 'Task is assigned to another operator');
        if (input.action === 'defer' && (!input.review_at || new Date(input.review_at) <= now))
            throw new TaskDecisionError(400, 'Choose a future review time');
        const data = { state: input.action === 'accept' ? 'accepted' : 'deferred', assignee: input.action === 'accept' ? input.operator : null,
            reviewAt: input.action === 'defer' ? new Date(input.review_at!) : null, reason: input.action === 'defer' ? input.reason ?? null : null };
        try {
            if (!existing)
                return await prisma.taskDecision.create({ data: { taskId: id, ...data } });
            const result = await prisma.taskDecision.updateMany({ where: { taskId: id, revision: input.revision }, data: { ...data, revision: { increment: 1 } } });
            if (result.count !== 1)
                throw new TaskDecisionError(409, 'Task changed; refresh before deciding');
            return prisma.taskDecision.findUniqueOrThrow({ where: { taskId: id } });
        }
        catch (error) {
            if ((error as {
                code?: string;
            }).code === 'P2002')
                throw new TaskDecisionError(409, 'Another operator has updated this task');
            throw error;
        }
    }
}
