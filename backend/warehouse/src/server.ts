import 'dotenv/config';
import { app } from './app.js';
import { outboxService } from './services/index.js';

// 3002 is the warehouse API port from contracts.md
const PORT = process.env.PORT || 3002;
const NODE_ENV = process.env.NODE_ENV || 'development';

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  console.log(`Environment: ${NODE_ENV}`);
});

// Messages that could not be delivered yet are sent again every 10 seconds, also after a restart (S3-13)
outboxService.startRetrying();
