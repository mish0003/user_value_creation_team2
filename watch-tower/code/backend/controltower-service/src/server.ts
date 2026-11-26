import 'dotenv/config';
import { createApp } from './app.js';
import { openDatabase } from './database.js';

const port = Number(process.env.PORT ?? 3006);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}
const database = openDatabase(process.env.DATABASE_PATH ?? './data/controltower.sqlite');
const app = createApp(database, process.env.CORS_ORIGIN);
const server = app.listen(port, () => {
  console.log(`Control Tower API listening on http://localhost:${port}/api`);
});

function shutdown() {
  server.close(() => {
    database.close();
  });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
