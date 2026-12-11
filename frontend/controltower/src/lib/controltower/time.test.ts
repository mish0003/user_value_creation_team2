import {describe,it,expect} from 'vitest';
import {formatTimestamp,reviewTimeToUtc} from './time';
describe('Amsterdam display and task review times',()=>{
 it('shows winter and summer offsets independently of machine timezone',()=>{
  expect(formatTimestamp('2026-12-09T10:00:00Z')).toContain('11:00');
  expect(formatTimestamp('2026-07-09T10:00:00Z')).toContain('12:00');
 });
 it('preserves calendar dates and handles missing times',()=>{
  expect(formatTimestamp('2026-12-09')).toBe('2026-12-09');
  expect(formatTimestamp(null)).toBe('Not supplied');
  expect(formatTimestamp('invalid')).toBe('Invalid time');
 });
 it('converts an Amsterdam date/time input into its UTC instant',()=>{
  expect(reviewTimeToUtc('2026-12-09T11:00')).toBe('2026-12-09T10:00:00.000Z');
  expect(reviewTimeToUtc('2026-07-09T12:00')).toBe('2026-07-09T10:00:00.000Z');
 });
 it('rejects invalid dates and skipped/repeated DST hours',()=>{
  for(const time of ['2026-03-29T02:30','2026-10-25T02:30','2026-02-30T12:00','garbage']) expect(()=>reviewTimeToUtc(time)).toThrow();
 });
});
