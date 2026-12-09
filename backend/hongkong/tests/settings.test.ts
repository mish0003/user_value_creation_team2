import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the services with fakes, so the tests need no SQLite file
const { getLeadTime, setLeadTime } = vi.hoisted(() => ({ getLeadTime: vi.fn(), setLeadTime: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ purchaseOrderService: {}, settingsService: { getLeadTime, setLeadTime } }));
import { app } from '../src/app.js';
import { describeLeadTime } from '../src/lib/settings.js';

let server: Server;
let baseUrl: string;

beforeAll(() => {
  server = app.listen(0);
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  vi.resetAllMocks();
});

function put(body: unknown) {
  return fetch(`${baseUrl}/api/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('GET /api/settings (US-HK-08)', () => {
  it('shows the default of 3 weeks while the supplier has not changed it', async () => {
    getLeadTime.mockResolvedValue({ leadTimeDays: 21, updatedAt: null });

    const response = await fetch(`${baseUrl}/api/settings`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meta.message_type).toBe('settings');
    expect(body.data).toEqual({ lead_time_days: 21, default_lead_time_days: 21, updated_at: null });
  });

  it('shows a changed lead time and when it was changed', async () => {
    getLeadTime.mockResolvedValue({ leadTimeDays: 14, updatedAt: new Date('2026-12-08T10:00:00Z') });

    const body = await (await fetch(`${baseUrl}/api/settings`)).json();

    expect(body.data).toEqual({ lead_time_days: 14, default_lead_time_days: 21, updated_at: '2026-12-08T10:00:00.000Z' });
  });
});

describe('PUT /api/settings (US-HK-08)', () => {
  it('saves a new lead time and answers with it', async () => {
    setLeadTime.mockResolvedValue({ leadTimeDays: 14, updatedAt: new Date('2026-12-08T10:00:00Z') });

    const response = await put({ lead_time_days: 14 });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(setLeadTime).toHaveBeenCalledWith(14);
    expect(body.data.lead_time_days).toBe(14);
  });

  it.each([
    [0, 'lead_time_days must be at least 1'],
    [121, 'lead_time_days must be at most 120'],
    [2.5, 'lead_time_days must be a whole number of days'],
    ['14', 'lead_time_days must be a whole number of days'],
  ])('refuses %j with 400 and a clear message', async (value, message) => {
    const response = await put({ lead_time_days: value });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details).toEqual([{ field: 'lead_time_days', message }]);
    expect(setLeadTime).not.toHaveBeenCalled();
  });

  it('refuses a body without lead_time_days', async () => {
    const response = await put({});
    expect(response.status).toBe(400);
    expect((await response.json()).error.details[0].field).toBe('lead_time_days');
  });
});

describe('describeLeadTime', () => {
  it('shows whole weeks next to the days', () => {
    expect(describeLeadTime(21)).toBe('21 days (3 weeks)');
    expect(describeLeadTime(7)).toBe('7 days (1 week)');
  });

  it('shows only days when it is not whole weeks', () => {
    expect(describeLeadTime(10)).toBe('10 days');
    expect(describeLeadTime(1)).toBe('1 day');
  });
});
