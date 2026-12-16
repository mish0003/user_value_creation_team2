import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Fake service, so these tests only check the breakdown endpoint: validation and answer (US-PR-07)
const { reportBreakdown } = vi.hoisted(() => ({ reportBreakdown: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ printJobService: { reportBreakdown, getStatusLabels: async () => ({ ready_to_print: 'Ready to print', started: 'Started', machine_breakdown: 'Machine breakdown' }) } }));

import { app } from '../src/app.js';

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

function reportBreakdownRequest(data: object) {
  return fetch(`${baseUrl}/api/print-jobs/breakdown`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ meta: {}, data }),
  });
}

describe('POST /api/print-jobs/breakdown', () => {
  it('passes each chosen job once and the repair time to the service', async () => {
    reportBreakdown.mockResolvedValue({ printJobs: [], controlTowerNotified: true });

    const response = await reportBreakdownRequest({ print_job_ids: [2, 3, 2], expected_repair_at: '2026-12-03T14:00:00Z' });

    expect(response.status).toBe(200);
    expect(reportBreakdown).toHaveBeenCalledWith([2, 3], new Date('2026-12-03T14:00:00Z'));
  });

  it('tells the operator the control tower will be told automatically when it is down (#288)', async () => {
    reportBreakdown.mockResolvedValue({ printJobs: [], controlTowerNotified: false });

    const body = await (await reportBreakdownRequest({ print_job_ids: [2], expected_repair_at: '2026-12-03T14:00:00Z' })).json();

    expect(body.data.control_tower_notified).toBe(false);
    expect(body.data.warning).toBe('Breakdown saved. The control tower is not reachable now; it will be told automatically.');
  });

  it('answers 400 when no print job is chosen', async () => {
    const response = await reportBreakdownRequest({ print_job_ids: [], expected_repair_at: '2026-12-03T14:00:00Z' });

    expect(response.status).toBe(400);
    expect(reportBreakdown).not.toHaveBeenCalled();
  });

  it('answers 400 when the repair time is not a real time', async () => {
    const response = await reportBreakdownRequest({ print_job_ids: [2], expected_repair_at: 'tomorrow' });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.details[0].field).toBe('data.expected_repair_at');
  });
});

describe('POST /api/print-jobs/repaired (US-PR-08)', () => {
  it('answers 400 when no print job is chosen', async () => {
    const response = await fetch(`${baseUrl}/api/print-jobs/repaired`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meta: {}, data: { print_job_ids: [] } }),
    });

    expect(response.status).toBe(400);
  });
});
