import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import { listOrders } from './database.js';

function metadata(messageType: string) {
  return {
    message_id: randomUUID(),
    message_type: messageType,
    source: 'controltower',
    sent_at: new Date().toISOString(),
    version: 1
  };
}

export function createApp(database: DatabaseSync, corsOrigin = 'http://localhost:5176') {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: corsOrigin }));
  app.use(express.json());

  app.get('/api/health', (_request, response) => {
    response.json({ status: 'ok', service: 'controltower' });
  });

  app.get('/api/orders', (_request, response) => {
    response.json({ meta: metadata('order_list'), data: { orders: listOrders(database) } });
  });

  app.use((_request, response) => {
    response.status(404).json({
      meta: metadata('error'),
      error: { code: 'NOT_FOUND', message: 'Endpoint not found', details: [] }
    });
  });

  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    const invalidJson = error instanceof SyntaxError && 'body' in error;
    response.status(invalidJson ? 400 : 500).json({
      meta: metadata('error'),
      error: {
        code: invalidJson ? 'VALIDATION_ERROR' : 'INTERNAL_ERROR',
        message: invalidJson ? 'Request body must be valid JSON' : 'Unable to process the request',
        details: []
      }
    });
  };
  app.use(handleError);
  return app;
}
