import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { printJobsRouter } from './routes/printJobs.js';
import { errorHandler } from './middleware/errorHandling.js';
import { requestLogger } from './middleware/requestLogger.js';

dotenv.config();

// 3004 is the printing API port from contracts.md
const PORT = process.env.PORT || 3004;
const NODE_ENV = process.env.NODE_ENV || 'development';

const app = express();

app.use(express.json());
app.use(cors()); // the printing frontend runs on another port (5174), so it needs CORS
app.use(requestLogger);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'printing-service', environment: NODE_ENV });
});

// All paths start with /api (contracts.md, section 1)
app.use('/api/print-jobs', printJobsRouter);

app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  console.log(`Environment: ${NODE_ENV}`);
});
