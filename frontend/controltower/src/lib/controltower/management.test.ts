import { describe, it, expect, vi } from 'vitest';
import { formatMetric, formatEvidence, loadManagement } from './management';
describe('management view', () => {
    it('does not request supervisor data for an operator', async () => { const request = vi.fn(); await expect(loadManagement('operator', request)).rejects.toThrow('Supervisor'); expect(request).not.toHaveBeenCalled(); });
    it('formats missing input as unavailable rather than a zero rate', () => { expect(formatMetric('cycle_time_hours', null)).toBe('Not available'); expect(formatMetric('on_time_delivery_rate', .5)).toBe('50.0%'); });
    it('uses the existing gateway and preserves evidence for chart drilldown', async () => { const report = { weeks: [{ evidence: { on_time_delivery_rate: [{ order_number: 'ORD-2026-000123' }] } }], missing_inputs: [] }; const request = vi.fn().mockResolvedValue({ data: report }); expect(await loadManagement('supervisor', request)).toEqual(report); expect(request.mock.calls[0][0]).toBe('/controltower/api/management/kpis?role=supervisor'); });
});

it('labels delivery drill-down outcomes in plain language', () => { expect(formatEvidence('on_time_delivery_rate', 1)).toBe('On time'); expect(formatEvidence('on_time_delivery_rate', 0)).toBe('Late'); });
