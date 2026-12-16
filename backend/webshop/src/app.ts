import express from 'express';
import cors from 'cors';
import { authRouter } from './routes/auth.js';
import { ordersRouter } from './routes/orders.js';
import { uploadsRouter } from './routes/uploads.js';
import { errorHandler } from './middleware/errorHandling.js';
import { requestLogger } from './middleware/requestLogger.js';

const NODE_ENV = process.env.NODE_ENV || 'development';

// Builds the Express app without starting it.
// server.ts starts it on port 3001; the tests start it on a free port.
export const app = express();

app.use(express.json());
app.use(cors()); // the web shop frontend runs on another port (5171), so it needs CORS
app.use(requestLogger);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'webshop', environment: NODE_ENV });
});

// All paths start with /api (contracts.md, section 1)
app.use('/api/auth', authRouter);
app.use('/api/orders', ordersRouter);
app.use('/api/uploads', uploadsRouter);

app.use(errorHandler);
