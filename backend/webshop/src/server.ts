import 'dotenv/config';
import { app } from './app.js';
import { outboxService } from './services/index.js';

// 3001 is the web shop API port from contracts.md
const PORT = process.env.PORT || 3001;
const NODE_ENV = process.env.NODE_ENV || 'development';

// Login tokens are signed with JWT_SECRET (US-WS-02), so the web shop cannot run without it
if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET is not set. Copy .env.example to .env.');
  process.exit(1);
}

app.listen(PORT, () => {
  // Resend messages to printing and the control tower that could not be delivered yet (every 10 seconds)
  outboxService.startRetrying();
  console.log(`Server running at http://localhost:${PORT}`);
  console.log(`Environment: ${NODE_ENV}`);
});
