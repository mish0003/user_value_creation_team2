import { prisma } from '../lib/prisma.js';
import { planningDate, planningPartner, planningInput, planningRange, capacityComparison } from '../lib/capacityPlanning.js';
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

// These limits are entered by the supervisor in orders/day. They do not update
// DHL slots, printing-machine settings, or any partner's production schedule.
managementRouter.use('/capacity', (req, res, next) => {
  if (req.query.role === 'supervisor') { next(); return; }
  res.status(403).json({ meta: createMeta('error'), error: { code: 'FORBIDDEN', message: 'Select the Supervisor role to manage capacity plans', details: [] } });
});
managementRouter.get('/capacity', asyncHandler(async (req, res) => {
  const from = planningDate.parse(req.query.from), to = planningDate.parse(req.query.to);
  let dates: string[];
  try { dates = planningRange(from, to); }
  catch (error) {
    if (!(error instanceof RangeError)) throw error;
    res.status(400).json({meta:createMeta('error'),error:{code:'VALIDATION_ERROR',message:error.message,details:[]}});return;
  }
  const [plans, orders] = await Promise.all([
    prisma.capacityPlan.findMany({where:{date:{gte:from,lte:to}}}),
    prisma.order.findMany({where:{status:{not:'delivered'},promisedDeliveryDate:{gte:from,lte:to}}}),
  ]);
  const days = dates.map(date => {
    const forecast = orders.filter(order => order.promisedDeliveryDate === date).length;
    function partnerPlan(partner: string) {
      const plan = plans.find(plan => plan.date === date && plan.partner === partner);
      return { ...capacityComparison(forecast, plan?.plannedOrders ?? null), updated_by: plan?.updatedBy ?? null, updated_at: plan?.updatedAt.toISOString() ?? null };
    }
    return {date, forecast_orders:forecast, printing:partnerPlan('printing'), dhl:partnerPlan('dhl')};
  });
  res.json({meta:createMeta('capacity_plan'),data:{source:'supervisor_plan',unit:'orders_per_day',forecast_basis:'open_orders_by_promised_delivery_date',days}});
}));
managementRouter.put('/capacity/:partner/:date', asyncHandler(async (req,res) => {
  const partner = planningPartner.parse(req.params.partner), date = planningDate.parse(req.params.date);
  const input = planningInput.parse(req.body);
  await prisma.capacityPlan.upsert({where:{partner_date:{partner,date}},
    create:{partner,date,plannedOrders:input.planned_orders,updatedBy:input.updated_by},
    update:{plannedOrders:input.planned_orders,updatedBy:input.updated_by}});
  res.json({meta:createMeta('capacity_plan_saved'),data:{partner,date,...input}});
}));
managementRouter.delete('/capacity/:partner/:date', asyncHandler(async (req,res) => {
  const partner = planningPartner.parse(req.params.partner), date = planningDate.parse(req.params.date);
  await prisma.capacityPlan.deleteMany({where:{partner,date}});
  res.json({meta:createMeta('capacity_plan_removed'),data:{partner,date}});
}));
