import 'dotenv/config';
import { app } from './app.js';
import { outboxService } from './services/index.js';

const PORT = process.env.PORT || 3005;
const NODE_ENV = process.env.NODE_ENV || 'development';

app.listen(PORT, () => {
  outboxService.startRetrying();
  console.log(`DHL service running at http://localhost:${PORT}`);
  console.log(`Environment: ${NODE_ENV}`);
});
