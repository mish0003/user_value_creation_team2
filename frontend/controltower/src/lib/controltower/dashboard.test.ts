import {describe,it,expect,vi} from 'vitest';
import {loadDashboard,loadDashboardKpis,partnerKey,supplyOverview,orderMatchesPartner,problemMatchesPartner,operationalSummary} from './dashboard';
import type {OrderOverview} from './orders';
import {loadEventFeed} from './alerts';
const order:OrderOverview={order_number:'ORD-2026-000123',customer_type:'B2B',status:'sent_to_print',open_exceptions:[],promised_delivery_date:'2026-12-17',last_update_at:'2026-12-16T10:00:00Z',responsible_partner:'printing'};
const problem={reference:'PO-2026-000044',issue:'Shipment held in customs',urgency:'High',responsible_party:'Hong Kong supplier',next_action:'Contact supplier'};
const feed={meta:{message_type:'order_created',source:'webshop',sent_at:'2026-12-16T10:00:00Z'},data:{order_number:order.order_number}};
function requester(){return vi.fn(async(path:string)=>{
 if(path.endsWith('/orders'))return {data:{orders:[order]}};
 if(path.endsWith('/events'))return {data:{events:[feed]}};
 if(path.includes('/management/kpis'))return {data:{weeks:[],missing_inputs:[],forecast_due_orders:[]}};
 throw new Error('Unexpected request');
});}
describe('Dashboard snapshot and source availability',()=>{
 it('never requests supervisor KPIs for an operator',async()=>{
  const request=requester();const snapshot=await loadDashboard(request);
  expect(request.mock.calls.map(call=>call[0])).toEqual(['/controltower/api/orders','/controltower/api/events']);
  expect(await loadDashboardKpis('operator',request)).toEqual({report:null,unavailable:false});
  expect(request.mock.calls).toHaveLength(2);
  expect(snapshot.orders.orders).toEqual([order]);
 });
 it('loads the existing supervisor KPI summary without dropping operational data',async()=>{
  const request=requester();const kpis=await loadDashboardKpis('supervisor',request);
  expect(request.mock.calls.map(call=>call[0])).toContain('/controltower/api/management/kpis?role=supervisor');
  expect(kpis.report?.weeks).toEqual([]);
 });
 it('keeps API failures distinct from real empty results',async()=>{
  const request=vi.fn().mockRejectedValue(new Error('offline'));
  const snapshot=await loadDashboard(request);
  expect(snapshot.orders.unavailable).toBe(true);expect(snapshot.feed.unavailable).toBe(true);expect((await loadDashboardKpis('supervisor',request)).unavailable).toBe(true);
  expect((await loadEventFeed(vi.fn().mockResolvedValue({data:{events:[]}}))).unavailable).toBe(false);
  expect((await loadEventFeed(vi.fn().mockResolvedValue({data:{events:[{}]}}))).unavailable).toBe(true);
 });
 it('keeps working order/event information when only KPI loading fails',async()=>{
  const normal=requester();const request=vi.fn((path:string)=>path.includes('/management/kpis')?Promise.reject(new Error('KPI down')):normal(path));
  const snapshot=await loadDashboard(request);
  expect(snapshot.orders.unavailable).toBe(false);expect(snapshot.feed.unavailable).toBe(false);expect((await loadDashboardKpis('supervisor',request)).unavailable).toBe(true);
 });
});
it('does not wait for a slow weekly KPI request before returning operational data',async()=>{
 let finish: (value:unknown)=>void=()=>{};
 const base=requester();
 const request=vi.fn((path:string)=>path.includes('/management/kpis')?new Promise(resolve=>{finish=resolve;}):base(path));
 const pending=loadDashboardKpis('supervisor',request);
 const snapshot=await loadDashboard(request);
 expect(snapshot.orders.orders).toHaveLength(1);
 finish({data:{weeks:[],missing_inputs:[],forecast_due_orders:[]}});
 expect((await pending).unavailable).toBe(false);
});
describe('Supply-chain attribution and filters',()=>{
 it('normalises the partner names used by order and alert APIs',()=>{
  expect(partnerKey('Hong Kong supplier')).toBe('hongkong');expect(partnerKey('DHL')).toBe('dhl');expect(partnerKey('Operations coordinator')).toBe('unassigned');
 });
 it('counts orders at the next responsible partner and PO/SKU problems at their owner',()=>{
  const stages=supplyOverview([order],[problem,{...problem,reference:'SKU02LW',responsible_party:'Warehouse'}]);
  expect(stages.find(stage=>stage.key==='printing')).toMatchObject({orders:1,problems:0});
  expect(stages.find(stage=>stage.key==='hongkong')).toMatchObject({orders:0,problems:1});
  expect(stages.find(stage=>stage.key==='warehouse')).toMatchObject({orders:0,problems:1});
 });
 it('keeps unknown/unassigned work visible instead of dropping it from the overview',()=>{
  const stages=supplyOverview([{...order,responsible_partner:null}],[{...problem,responsible_party:'Operations coordinator'}]);
  expect(stages.find(stage=>stage.key==='unassigned')).toMatchObject({orders:1,problems:1});
 });
 it('filters problems by owner and orders by their next partner, independently',()=>{
  expect(orderMatchesPartner(order,'all')).toBe(true);expect(orderMatchesPartner(order,'printing')).toBe(true);expect(orderMatchesPartner(order,'hongkong')).toBe(false);
  expect(problemMatchesPartner(problem,'hongkong')).toBe(true);expect(problemMatchesPartner(problem,'printing')).toBe(false);
 });
 it('distinguishes a forecast risk from an already overdue open order',()=>{
  const eta={meta:{message_type:'in_transit',source:'dhl',sent_at:'2026-12-16T11:00:00Z'},data:{order_number:order.order_number,eta:'2026-12-18T10:00:00Z'}};
  expect(operationalSummary([order],[eta],new Date('2026-12-16T12:00:00Z'))).toEqual({open:1,atRisk:1,overdue:0});
  expect(operationalSummary([order],[],new Date('2026-12-18T12:00:00Z'))).toEqual({open:1,atRisk:0,overdue:1});
 });
});
