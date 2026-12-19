import {describe,it,expect} from 'vitest';
import {deliveryEvidence} from '../src/lib/deliveryEvidence.js';
const number='ORD-2026-000001';
function event(type:string,leg:string,value:string,sent='2026-12-16T12:00:00Z'){
 return {messageType:type,source:'dhl',sentAt:new Date(sent),envelope:JSON.stringify({data:{order_number:number,leg,eta:value,delivered_at:value}})};
}
describe('customer delivery evidence',()=>{
 it('ignores upstream legs even when they have a newer timestamp',()=>{
  const rows=[event('delivered','warehouse_to_printing','2026-12-19T13:00:00Z'),event('delivered','print_to_customer','2026-12-18T12:00:00Z','2026-12-15T12:00:00Z'),event('in_transit','hk_to_warehouse','2026-12-22T13:00:00Z')];
  expect(deliveryEvidence(number,rows)).toEqual({eta:null,deliveredAt:'2026-12-18T12:00:00Z'});
 });
 it('does not use another order or invalid timestamps as delivery evidence',()=>{
  expect(deliveryEvidence('ORD-2026-000002',[event('delivered','print_to_customer','2026-12-18T12:00:00Z')])).toEqual({eta:null,deliveredAt:null});
  expect(deliveryEvidence(number,[event('delivered','print_to_customer','invalid')]).deliveredAt).toBeNull();
 });
 it('uses the newest customer ETA regardless of arrival order',()=>{
  expect(deliveryEvidence(number,[event('in_transit','print_to_customer','2026-12-17T10:00:00Z','2026-12-15T10:00:00Z'),event('in_transit','print_to_customer','2026-12-20T10:00:00Z')]).eta).toBe('2026-12-20T10:00:00Z');
 });
});
