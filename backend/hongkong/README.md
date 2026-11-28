# Hong Kong supplier service

REST API for the Hong Kong supplier (Novelty Goods Inc.). Port `3003`, with its own SQLite database. Reached through the gateway at `/hongkong/...` (the gateway strips the prefix).

Design: use case diagram, use case specifications and ERD in `products/` (Hong Kong). Message format and endpoints: `contracts.md`, section 5.4.

## Run locally

```bash
cp .env.example .env
npm install            # also generates the Prisma client
npm run prisma:migrate
npm run prisma:seed    # 3 demo purchase orders, lead time 21 days
npm run dev            # http://localhost:3003
```

## Tests

```bash
npm test               # unit tests (Vitest), no database needed
npm run test:api       # smoke test against the running server (npm run dev first)
```

## Endpoints

| Method | Path | What | Requirement |
|---|---|---|---|
| `GET` | `/health` | Health check | – |
| `GET` | `/api/purchase-orders` | All purchase orders with their lines, newest first (for our own page) | HK-03 |
| `GET` | `/api/purchase-orders/{po_number}` | Status of one purchase order: `status`, `eta`, `planned_dispatch_date`, `lines` | HK-08 |

Errors use the contract format (`meta` + `error`): `400 VALIDATION_ERROR` for a badly formatted `po_number`, `404 NOT_FOUND` for an unknown one, `500 INTERNAL_ERROR` for anything else.
