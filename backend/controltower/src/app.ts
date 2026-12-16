import { tasksRouter } from './routes/tasks.js';
import express from 'express';
import cors from 'cors';
import {managementRouter} from './routes/management.js';
import { ordersRouter } from './routes/orders.js';
import { eventsRouter } from './routes/events.js';
import { errorHandler } from './middleware/errorHandling.js';
import { requestLogger } from './middleware/requestLogger.js';
import { createMeta } from './lib/messages.js';

const NODE_ENV = process.env.NODE_ENV || 'development';

export const app = express();

app.use(express.json());
app.use(cors());
app.use(requestLogger);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'controltower', environment: NODE_ENV });
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'controltower' });
});

app.use('/api/management', managementRouter);
app.use('/api/orders', ordersRouter);
app.use('/api/events', eventsRouter);
app.use('/api/tasks', tasksRouter);

app.use((_req, res) => {
  res.status(404).json({
    meta: createMeta('error'),
    error: { code: 'NOT_FOUND', message: 'Endpoint not found', details: [] },
  });
});

app.use(errorHandler);
