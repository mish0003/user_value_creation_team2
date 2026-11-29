# Control Tower service

Sprint 1 tasks T15 and T6f. This service follows the shared Express, Prisma 7 and SQLite backend template in `backend/controltower/`, including its route/service separation, generated Prisma client, migrations, request logger and error middleware.

## Run locally

Use Node.js 24. From `backend/controltower/`:

```sh
cp .env.example .env
npm ci
npm run prisma:deploy
npm run prisma:seed
npm run dev
```

The migration scripts initialize a fresh SQLite file through the same Prisma adapter before applying migrations. The API listens on port `3006`. `DATABASE_URL` chooses this service's SQLite file. The optional seed creates one demo order while preserving an existing order's state. The template's initial migration is retained for developers who already created the placeholder database. The new migration replaces the car table with the order projection.

From `backend/api-gateway/`, copy its `.env.example`, install dependencies and run `npm run dev`. Its default port is `3000`. From `frontend/`, copy its `.env.example`, install dependencies and run `npm run dev`. Open `http://localhost:5173/controltower`.

The dashboard is part of the team's shared SvelteKit app. It uses the existing `#lib/api.js` helper to call `/controltower/api/orders` through `VITE_GATEWAY_URL`. The gateway forwards that to `/api/orders` on this service. This follows the current dev branch layout and the merged Printing and DHL implementations. The earlier standalone frontend and direct SQLite implementation have been replaced.

## Interface and integration

- `GET /health` retains the template probe with service and environment.
- `GET /api/health` returns `{ "status": "ok", "service": "controltower" }` for the shared skeleton convention.
- `GET /api/orders` returns the seven overview fields from contracts.md v1.1 section 5.5 in `data.orders[]`. Metadata uses `message_id`, `message_type`, `source`, `sent_at` and `version: 1`.

The `Order` model uses camelCase Prisma fields mapped to snake_case SQLite columns. The route maps Prisma rows to the contract response. The dashboard loads on entry, refreshes every three seconds and supports manual refresh, empty and unavailable states.

Ivan's event-ingestion work can populate `prisma.order` through the shared client in `src/lib/prisma.ts`. Status updates remain partner-driven. The order-detail and event-feed endpoints and shared Docker Compose are separate integration tasks under #1. Coordinate future schema changes with ingestion so both use the same projection.

## Checks

```sh
npm run type-check
npm test
npm run build
```

With the API running, `npm run test:api` checks the health probe and order-list endpoint. Run `npm test`, `npm run check` and `npm run build` in `frontend/` for the shared application. Control Tower tests use the same Vitest route/service mocking pattern as Printing and DHL. Live migration and seeded-order checks verify the Prisma/SQLite integration.
