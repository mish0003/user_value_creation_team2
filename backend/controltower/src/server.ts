import 'dotenv/config';
import { app } from './app.js';

const PORT = process.env.PORT || 3006;
const NODE_ENV = process.env.NODE_ENV || 'development';

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  console.log(`Environment: ${NODE_ENV}`);
});
