import { describe, it, expect } from 'vitest';
import { comparePriority } from './priority';
describe('alert priority', () => { it('keeps high-urgency consumers above low-urgency business orders', () => { const items = [{ urgency: 'Low' as const, customer_type: 'B2B' }, { urgency: 'High' as const, customer_type: 'B2C' }, { urgency: 'High' as const, customer_type: 'B2B' }]; expect(items.sort(comparePriority).map(i => `${i.urgency}:${i.customer_type}`)).toEqual(['High:B2B', 'High:B2C', 'Low:B2B']); }); });
