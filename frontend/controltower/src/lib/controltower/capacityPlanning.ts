import { api } from '#lib/api.js';
export interface Plan { planned_orders: number|null; over_capacity: boolean|null; updated_by: string|null; updated_at: string|null }
export interface CapacityDay { date:string; forecast_orders:number; printing:Plan; dhl:Plan }
export async function loadCapacity(from:string,to:string):Promise<CapacityDay[]> {
  const params=new URLSearchParams({role:'supervisor',from,to});
  return (await api(`/controltower/api/management/capacity?${params}`,{signal:AbortSignal.timeout(5000)})).data.days;
}
export async function saveCapacity(partner:string,date:string,planned_orders:number,updated_by:string) {
  return api(`/controltower/api/management/capacity/${partner}/${date}?role=supervisor`,{method:'PUT',body:JSON.stringify({planned_orders,updated_by})});
}
export function planningStatus(plan:Plan) {
 return plan.planned_orders===null?'Not supplied':plan.over_capacity?'Over capacity':'Within capacity';
}
