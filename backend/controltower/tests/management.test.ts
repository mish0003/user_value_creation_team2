import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../src/services/ManagementService.js', () => ({ ManagementService: class {
        getKpis = get;
    } }));
import { app } from '../src/app.js';
let server: Server, base: string;
beforeAll(() => { server = app.listen(0); base = `http://localhost:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));
describe('management demo role boundary', () => {
    it('rejects operator and absent roles before querying metrics', async () => { expect((await fetch(base + '/api/management/kpis')).status).toBe(403); expect((await fetch(base + '/api/management/kpis?role=operator')).status).toBe(403); expect(get).not.toHaveBeenCalled(); });
    it('returns metrics for a supervisor', async () => { get.mockResolvedValue({ weeks: [], missing_inputs: ['Numeric capacity missing'] }); const response = await fetch(base + '/api/management/kpis?role=supervisor'); expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ meta: { message_type: 'weekly_kpis' }, data: { weeks: [] } }); });
});
