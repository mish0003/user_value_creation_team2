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
| `POST` | `/api/purchase-orders/{po_number}/dispatch` | "Dispatch" button. Body `{ "eta": "YYYY-MM-DD" }`. Saves a shipment with an ASN number for the whole order and sends `po_dispatched` to the control tower | HK-03, T20 |
| `POST` | `/api/purchase-orders/{po_number}/dispatch-notice` | "Resend dispatch notice" button: sends `po_dispatched` again with its original `message_id` when the control tower was not reached | HK-03 (E3) |

If the control tower cannot be reached, the shipment is still saved and the answer has `control_tower_notified: false` plus a `warning`; the page then shows the resend button. The control tower URL comes from `CONTROLTOWER_URL` (see `.env.example`).

Errors use the contract format (`meta` + `error`): `400 VALIDATION_ERROR` for a badly formatted `po_number` or an ETA before today, `404 NOT_FOUND` for an unknown purchase order, `409 INVALID_STATUS` when it is already dispatched, `409 ALREADY_SENT` when the notice already arrived, `500 INTERNAL_ERROR` for anything else.
