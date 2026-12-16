import express from 'express';
import cors from 'cors';
import { purchaseOrdersRouter } from './routes/purchaseOrders.js';
import { customsRouter } from './routes/customs.js';
import { errorHandler } from './middleware/errorHandling.js';
import { requestLogger } from './middleware/requestLogger.js';
import { settingsRouter } from './routes/settings.js';

const NODE_ENV = process.env.NODE_ENV || 'development';

// The app is in its own file, so the unit tests can start it without a fixed port
export const app = express();

app.use(express.json());
app.use(cors());
app.use(requestLogger);

// US-HK-08: the replenishment lead time for our settings page
app.use('/api/settings', settingsRouter);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'hongkong', environment: NODE_ENV });
});

app.use('/api/purchase-orders', purchaseOrdersRouter);
app.use('/api/purchase-orders', customsRouter); // demo customs hold and release (US-HK-09, US-HK-10)

app.use(errorHandler);
