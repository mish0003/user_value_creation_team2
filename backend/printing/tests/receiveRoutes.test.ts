import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Fake service, so these tests only check the endpoints: validation, status codes and answers
const { createPrintJob, markBlanksReady, createReprint } = vi.hoisted(() => ({
  createPrintJob: vi.fn(),
  markBlanksReady: vi.fn(),
  createReprint: vi.fn(),
}));
vi.mock('../src/services/index.js', () => ({ printJobService: { createPrintJob, markBlanksReady, createReprint } }));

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

function post(path: string, body: object) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// A create_print_job message exactly as the web shop sends it (contracts.md 5.2)
const createPrintJobMessage = {
  meta: { message_type: 'create_print_job', source: 'webshop' },
  data: {
    order_number: 'ORD-2026-000200',
    line_number: 1,
    sku: 'SKU02LW',
    product_type: 'Mug',
    size: 'L',
    quantity: 2,
    photo_url: null,
    text: null,
    delivery_address: {
      recipient_name: 'Fiona de Vries',
      street: 'Edisonweg',
      house_number: '4',
      postal_code: '4382 NW',
      city: 'Vlissingen',
      country: 'NL',
    },
  },
};

describe('POST /api/print-jobs', () => {
  it('answers 201 with print_job_id and status waiting_for_blanks', async () => {
    createPrintJob.mockResolvedValue({ id: 7, status: 'waiting_for_blanks' });

    const response = await post('/api/print-jobs', createPrintJobMessage);
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data).toEqual({ print_job_id: 7, status: 'waiting_for_blanks' });
    expect(createPrintJob).toHaveBeenCalledWith(expect.objectContaining({
      orderNumber: 'ORD-2026-000200',
      size: 'L',
      recipientName: 'Fiona de Vries',
    }));
  });

  it('accepts a product without a size (size null)', async () => {
    createPrintJob.mockResolvedValue({ id: 8, status: 'waiting_for_blanks' });

    const message = { ...createPrintJobMessage, data: { ...createPrintJobMessage.data, size: null } };
    const response = await post('/api/print-jobs', message);

    expect(response.status).toBe(201);
    expect(createPrintJob).toHaveBeenCalledWith(expect.objectContaining({ size: null }));
  });

  it('answers 400 VALIDATION_ERROR and names the missing field', async () => {
    const { sku: _missing, ...dataWithoutSku } = createPrintJobMessage.data;

    const response = await post('/api/print-jobs', { ...createPrintJobMessage, data: dataWithoutSku });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details[0].field).toBe('data.sku');
    expect(createPrintJob).not.toHaveBeenCalled();
  });
});

describe('POST /api/print-jobs/blanks-ready', () => {
  it('answers 200 with the number of jobs that are ready to print', async () => {
    markBlanksReady.mockResolvedValue(2);

    const response = await post('/api/print-jobs/blanks-ready', {
      meta: { message_type: 'blanks_ready', source: 'warehouse' },
      data: { order_number: 'ORD-2026-000200' },
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toEqual({ order_number: 'ORD-2026-000200', ready_to_print: 2 });
  });

  it('answers 400 for a wrong order_number', async () => {
    const response = await post('/api/print-jobs/blanks-ready', { data: { order_number: 'hello' } });

    expect(response.status).toBe(400);
    expect(markBlanksReady).not.toHaveBeenCalled();
  });
});

describe('POST /api/print-jobs/reprint (US-PR-11)', () => {
  it('answers 201 with the new reprint job', async () => {
    createReprint.mockResolvedValue({ id: 30, printNumber: 'PRN-000030', reprintNumber: 1, status: 'ready_to_print' });

    const response = await post('/api/print-jobs/reprint', {
      meta: { message_type: 'create_reprint_job', source: 'controltower' },
      data: { order_number: 'ORD-2026-000200', line_number: 1 },
    });
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(createReprint).toHaveBeenCalledWith('ORD-2026-000200', 1);
    expect(body.data).toEqual({ print_job_id: 30, print_number: 'PRN-000030', reprint_number: 1, status: 'ready_to_print' });
  });

  it('answers 400 when the line number is missing', async () => {
    const response = await post('/api/print-jobs/reprint', { data: { order_number: 'ORD-2026-000200' } });

    expect(response.status).toBe(400);
    expect(createReprint).not.toHaveBeenCalled();
  });
});
