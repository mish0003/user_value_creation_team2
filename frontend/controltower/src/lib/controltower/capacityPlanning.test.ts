import {describe,it,expect} from 'vitest';
import {planningStatus,formatPlanningDate,formatPlanningTimestamp} from './capacityPlanning';
describe('Capacity planning labels',()=>{
 const plan={planned_orders:null,over_capacity:null,updated_by:null,updated_at:null};
 it('distinguishes missing capacity, explicit zero and over-capacity days',()=>{
  expect(planningStatus(plan)).toBe('Not supplied');
  expect(planningStatus({...plan,planned_orders:0,over_capacity:false})).toBe('Within capacity');
  expect(planningStatus({...plan,planned_orders:0,over_capacity:true})).toBe('Over capacity');
 });
});

describe('Capacity display dates',()=>{
 it('uses day-month-year without shifting planning dates',()=>{
  expect(formatPlanningDate('2026-12-10')).toBe('10-12-2026');
  expect(formatPlanningDate('2027-01-01')).toBe('01-01-2027');
 });
 it('uses Amsterdam time and day-month-year in the audit list',()=>{
  expect(formatPlanningTimestamp('2026-12-09T23:30:00Z')).toBe('10-12-2026, 00:30');
  expect(formatPlanningTimestamp('2026-07-09T10:00:00Z')).toBe('09-07-2026, 12:00');
 });
});
