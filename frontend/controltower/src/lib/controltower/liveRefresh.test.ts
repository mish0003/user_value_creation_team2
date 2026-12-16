import { describe, expect, it } from 'vitest';
import { DASHBOARD_REFRESH_MS, EVENT_VISIBLE_WITHIN_MS } from './liveRefresh';

describe('live dashboard (US-CT-25)', () => {
  it('refreshes often enough that a partner event is visible within 5 seconds', () => {
    expect(EVENT_VISIBLE_WITHIN_MS).toBe(5000);
    // At least one second is left for the request that fetches the new event
    expect(DASHBOARD_REFRESH_MS).toBeLessThanOrEqual(EVENT_VISIBLE_WITHIN_MS - 1000);
  });
});
