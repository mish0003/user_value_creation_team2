# Control Tower skeleton

Sprint 1 tasks T15 and T6f, owned by Mikolaj after the task swap with Mees. The existing repository folder is named `watch-tower`; the service identifies itself as `controltower`.

## Run locally

Use Node.js 24 or newer. SQLite uses Node's built-in `node:sqlite` module, which may print an experimental warning on Node 24. The existing starter examples remain alongside this service.

Backend, from `watch-tower/code/backend/controltower-service`:

```sh
npm ci
cp .env.example .env
npm run dev
```

Frontend, from `watch-tower/code/frontend`, in a second terminal:

```sh
npm ci
cp .env.example .env
npm run dev
```

Open http://localhost:5176. The API listens on port 3006. It creates `data/controltower.sqlite` and the order projection table at startup. An empty database displays “No orders received yet.” Set `DATABASE_PATH`, `CORS_ORIGIN`, `PORT` and `CONTROLTOWER_API_URL` through the supplied environment examples as appropriate. For a frontend running in Docker, set `CONTROLTOWER_API_URL=http://controltower:3006/api`.

## Current interface

- `GET /api/health` returns `{ "status": "ok", "service": "controltower" }`, following the shared skeleton requirement in issue #21.
- `GET /api/orders` returns `data.orders[]` with all seven fields from contracts.md v1.1 section 5.5, including `last_update_at` and `responsible_partner`. Success and error metadata use `message_id`, `message_type`, `source`, `sent_at` and `version: 1`. The health probe uses the shared health shape.
- The dashboard requests fresh data every three seconds and offers manual refresh, empty and unavailable states. It uses a server-side API URL so the browser does not depend on Docker service DNS.

Ivan's event-ingestion work will populate the shared order projection. It can reuse the exported `openDatabase` connection and the schema in `src/database.ts`. Agree schema changes through review. The skeleton has the five contract status values, retains `open_exceptions` as a JSON array, and preserves `order_number` as the primary key. Storage of `last_event`, ETA and event deduplication will accompany ingestion and the order-detail/message-feed endpoints. Avoid database updates from the dashboard.

The prototype uses direct REST calls between partners. Root Docker Compose and `POST /api/events`, order detail, message feed and alert rules are separately assigned integration work.

## Check and build

Backend:

```sh
npm run type-check
npm test
npm run build
npm start
```

Frontend:

```sh
npm run check
npm test
npm run build
npm start
```

Tests use an isolated SQLite database and mocked frontend fetch calls. They cover the health probe, contract order-list fields and envelope, empty state, persistence across restarts, stable ordering, safe storage failures, malformed JSON and frontend upstream failures. Production builds run on the same ports as local development by default.
