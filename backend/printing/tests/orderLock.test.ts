import { describe, it, expect } from 'vitest';
import { oneAtATimePerOrder } from '../src/lib/orderLock.js';

// Review of #234: work for the same order runs one after the other
describe('oneAtATimePerOrder', () => {
  it('runs work for the same order one after the other', async () => {
    const steps: string[] = [];
    const slowWork = async (name: string) => {
      steps.push(`${name} start`);
      await new Promise((resolve) => setTimeout(resolve, 10));
      steps.push(`${name} end`);
    };

    await Promise.all([
      oneAtATimePerOrder('ORD-2026-000104', () => slowWork('first')),
      oneAtATimePerOrder('ORD-2026-000104', () => slowWork('second')),
    ]);

    expect(steps).toEqual(['first start', 'first end', 'second start', 'second end']);
  });

  it('does not let different orders wait for each other', async () => {
    const steps: string[] = [];
    let finishFirstOrder: () => void = () => {};
    const firstOrder = oneAtATimePerOrder('ORD-2026-000104', () => new Promise<void>((resolve) => { finishFirstOrder = resolve; }));

    // The other order is done while the first order is still busy
    await oneAtATimePerOrder('ORD-2026-000105', async () => { steps.push('other order done'); });
    expect(steps).toEqual(['other order done']);

    finishFirstOrder();
    await firstOrder;
  });

  it('still runs the next click when the previous click for the order failed', async () => {
    const failed = oneAtATimePerOrder('ORD-2026-000104', async () => { throw new Error('DHL down'); });
    const next = oneAtATimePerOrder('ORD-2026-000104', async () => 'booked');

    await expect(failed).rejects.toThrow('DHL down');
    await expect(next).resolves.toBe('booked');
  });
});
