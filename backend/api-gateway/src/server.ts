// Load .env before the route modules are evaluated: they read the *_URL variables at import time
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { serviceProxies, SERVICES } from './routes/services.js';
import { errorHandler } from './middleware/errorHandling.js';

const PORT = process.env.PORT || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';

const app = express();

app.use(express.json());
app.use(cors());

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'api-gateway',
    environment: NODE_ENV,
    upstreams: Object.fromEntries(SERVICES.map((s) => [s.prefix.slice(1), s.target])),
  });
});

app.use(serviceProxies);

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`API gateway running at http://localhost:${PORT}`);
  console.log(`Environment: ${NODE_ENV}`);
  SERVICES.forEach((s) => console.log(`→ ${s.prefix.padEnd(14)} → ${s.target}`));
});