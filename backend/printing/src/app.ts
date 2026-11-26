import express from 'express';
import cors from 'cors';
import { printJobsRouter } from './routes/printJobs.js';
import { errorHandler } from './middleware/errorHandling.js';
import { requestLogger } from './middleware/requestLogger.js';

const NODE_ENV = process.env.NODE_ENV || 'development';

// Builds the Express app without starting it.
// server.ts starts it on port 3004; the tests start it on a free port.
export const app = express();

app.use(express.json());
app.use(cors()); // the printing frontend runs on another port (5174), so it needs CORS
app.use(requestLogger);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'printing-service', environment: NODE_ENV });
});

// All paths start with /api (contracts.md, section 1)
app.use('/api/print-jobs', printJobsRouter);

app.use(errorHandler);
