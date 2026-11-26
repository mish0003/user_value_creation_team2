import 'dotenv/config';
import { app } from './app.js';

const PORT = process.env.PORT || 3005;
const NODE_ENV = process.env.NODE_ENV || 'development';

app.listen(PORT, () => {
  console.log(`DHL service running at http://localhost:${PORT}`);
  console.log(`Environment: ${NODE_ENV}`);
});
