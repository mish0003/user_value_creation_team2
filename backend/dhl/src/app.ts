import express from 'express';
import cors from 'cors';
import { shipmentsRouter } from './routes/shipments.js';
import { bookingsRouter } from './routes/bookings.js';
import { capacityRouter } from './routes/capacity.js';
import { errorHandler } from './middleware/errorHandling.js';
import { requestLogger } from './middleware/requestLogger.js';

const NODE_ENV = process.env.NODE_ENV || 'development';

export const app = express();

app.use(express.json());
app.use(cors());
app.use(requestLogger);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'dhl', environment: NODE_ENV });
});

app.use('/api/bookings', bookingsRouter);
app.use('/api/shipments', shipmentsRouter);
app.use('/api/capacity', capacityRouter);

app.use(errorHandler);
