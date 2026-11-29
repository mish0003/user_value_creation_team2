import 'dotenv/config';
import { app } from './app.js';

const PORT = process.env.PORT || 3003;
const NODE_ENV = process.env.NODE_ENV || 'development';

app.listen(PORT, () => {
  console.log(`Hong Kong supplier service running at http://localhost:${PORT}`);
  console.log(`Environment: ${NODE_ENV}`);
});
