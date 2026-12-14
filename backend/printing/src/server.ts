import 'dotenv/config';
import { app } from './app.js';
import { outboxService } from './services/index.js';

// 3004 is the printing API port from contracts.md
const PORT = process.env.PORT || 3004;
const NODE_ENV = process.env.NODE_ENV || 'development';

app.listen(PORT, () => {
  // #288: send control tower events that are still in the outbox, now and every 10 seconds
  outboxService.startRetrying();
  console.log(`Server running at http://localhost:${PORT}`);
  console.log(`Environment: ${NODE_ENV}`);
});
