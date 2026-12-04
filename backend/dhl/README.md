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
- `POST /api/bookings` - create a transport booking (called by Printing)
- `GET /api/shipments` - list shipments (optional `?order_number=ORD-2026-000123`)
- `GET /api/shipments/:shipmentId` - get full shipment details and event history
- `POST /api/shipments/:shipmentId/status` - update status (`picked_up`, `in_transit`, `delivered`, `failed_delivery`) and notify control tower
- `PATCH /api/shipments/:shipmentId/eta` - update expected delivery time and notify control tower
- `GET /api/capacity/shortages` - list active capacity shortages
- `POST /api/capacity/shortage` - report a capacity shortage for a date (demo)
- `POST /api/capacity/shortage/end` - end an active capacity shortage for a date (demo)
