# DHL Service

REST API for the DHL (LSP) microservice. Runs on port `3005` with its own SQLite database.

## Setup & run

```bash
npm ci
cp .env.example .env
npx prisma migrate deploy
npm run prisma:seed
npm run dev
```

## Endpoints

- `GET /health` - health check
- `GET /api/shipments` - list shipments (optional `?order_number=ORD-2026-000123`)
