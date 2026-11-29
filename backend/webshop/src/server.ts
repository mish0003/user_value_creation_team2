import 'dotenv/config';
import { app } from './app.js';
import { outboxService } from './services/index.js';

// 3001 is the web shop API port from contracts.md
const PORT = process.env.PORT || 3001;
const NODE_ENV = process.env.NODE_ENV || 'development';

app.listen(PORT, () => {
  // Resend messages to printing and the control tower that could not be delivered yet (every 10 seconds)
  outboxService.startRetrying();
  console.log(`Server running at http://localhost:${PORT}`);
  console.log(`Environment: ${NODE_ENV}`);
});
