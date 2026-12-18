import 'dotenv/config';
import { app } from './app.js';
import { outboxService } from './services/index.js';

const PORT = process.env.PORT || 3003;
const NODE_ENV = process.env.NODE_ENV || 'development';

app.listen(PORT, () => {
  // Resend messages to the control tower and DHL that could not be delivered yet (every 10 seconds, S3-17)
  outboxService.startRetrying();
  console.log(`Hong Kong supplier service running at http://localhost:${PORT}`);
  console.log(`Environment: ${NODE_ENV}`);
});
