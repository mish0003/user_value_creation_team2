import express from 'express';
import cors from 'cors';
import { purchaseOrdersRouter } from './routes/purchaseOrders.js';
import { errorHandler } from './middleware/errorHandling.js';
import { requestLogger } from './middleware/requestLogger.js';
import { settingsRouter } from './routes/settings.js';
import { uploadsRouter } from './routes/uploads.js';

const NODE_ENV = process.env.NODE_ENV || 'development';

// The app is in its own file, so the unit tests can start it without a fixed port
export const app = express();

app.use(express.json());
app.use(cors());
app.use(requestLogger);

// US-HK-08: the replenishment lead time for our settings page
app.use('/api/settings', settingsRouter);

// Product photos for the catalog on our page ("New product"), like the web shop's photo upload
app.use('/api/uploads', uploadsRouter);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'hongkong', environment: NODE_ENV });
});

app.use('/api/purchase-orders', purchaseOrdersRouter);

app.use(errorHandler);
