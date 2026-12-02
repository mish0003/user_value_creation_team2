import express from 'express';
import cors from 'cors';
import { productsRouter } from './routes/products.js';
import { stockRouter } from './routes/stock.js';
import { reservationsRouter } from './routes/reservations.js';
import { ordersRouter } from './routes/orders.js';
import { alertsRouter } from './routes/alerts.js';
import { purchaseOrdersRouter } from './routes/purchaseOrders.js';
import { errorHandler } from './middleware/errorHandling.js';
import { requestLogger } from './middleware/requestLogger.js';

const NODE_ENV = process.env.NODE_ENV || 'development';

// Builds the Express app without starting it.
// server.ts starts it on port 3002; the tests start it on a free port.
export const app = express();

app.use(express.json());
app.use(cors()); // the frontend runs on another port, so it needs CORS
app.use(requestLogger);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'warehouse', environment: NODE_ENV });
});

// All paths start with /api (contracts.md, section 1)
app.use('/api/products', productsRouter); // web shop: product list
app.use('/api/stock', stockRouter); // stock overview, availability check and stock correction
app.use('/api/reservations', reservationsRouter); // web shop: reserve, status and release
app.use('/api/orders', ordersRouter); // the "Sent to print" button
app.use('/api/alerts', alertsRouter); // low-stock alerts on the warehouse page (US-WH-07)
app.use('/api/purchase-orders', purchaseOrdersRouter); // purchase orders to Hong Kong and their goods receipt (US-WH-09)

app.use(errorHandler);
