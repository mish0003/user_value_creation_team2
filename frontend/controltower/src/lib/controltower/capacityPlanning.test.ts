import {describe,it,expect} from 'vitest';
import {planningStatus} from './capacityPlanning';
describe('Capacity planning labels',()=>{
 const plan={planned_orders:null,over_capacity:null,updated_by:null,updated_at:null};
 it('distinguishes missing capacity, explicit zero and over-capacity days',()=>{
  expect(planningStatus(plan)).toBe('Not supplied');
  expect(planningStatus({...plan,planned_orders:0,over_capacity:false})).toBe('Within capacity');
  expect(planningStatus({...plan,planned_orders:0,over_capacity:true})).toBe('Over capacity');
 });
});
