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
| `POST` | `/api/purchase-orders/{po_number}/dispatch` | The *Dispatch* button: ships every line in full and sends `po_dispatched` to the control tower | HK-03 |
| `POST` | `/api/purchase-orders/{po_number}/dispatch-notice` | The *Resend* button: sends `po_dispatched` again when the control tower was down | HK-03 |

Errors use the contract format (`meta` + `error`): `400 VALIDATION_ERROR` for a badly formatted `po_number`, `404 NOT_FOUND` for an unknown one, `409 DUPLICATE` when dispatching a purchase order twice, `409 INVALID_STATUS` when resending for one that is not dispatched, `500 INTERNAL_ERROR` for anything else.

`GET` answers include `dispatch_notice_sent`: `true` when the control tower got the dispatch notice, `false` when it still has to be resent, `null` while the purchase order is not dispatched.

## Dispatch (T20)

Pressing *Dispatch* on the Hong Kong page:

1. creates one shipment (`ASN-000045` for `PO-2026-000045`) with **every line in full**; partial dispatch (HK-06) is not built yet,
2. sets the ETA at the warehouse to the dispatch date + `TRANSIT_DAYS` (default 15 days, to be confirmed with the client),
3. marks the purchase order as `dispatched`,
4. sends `po_dispatched` to the control tower (contracts.md, section 6), where it shows in the message feed:

```json
{
  "meta": { "message_id": "…", "message_type": "po_dispatched", "source": "hongkong", "sent_at": "2026-11-29T10:00:01.000Z", "version": 1 },
  "data": {
    "po_number": "PO-2026-000045",
    "lines": [{ "line_number": 1, "sku": "SKU02LW", "quantity": 200 }, { "line_number": 2, "sku": "SKU01SB", "quantity": 100 }],
    "dispatched_at": "2026-11-29T10:00:00.000Z",
    "eta": "2026-12-14T00:00:00Z"
  }
}
```

The ETA is a date, but the control tower expects timestamps in events, so it is sent as midnight UTC of that day.

Steps 1–3 happen in one transaction. If the control tower cannot be reached, the purchase order **stays dispatched** and the page shows a warning and a *Resend* button. *Resend* sends the same notice with the **same `message_id`**, which the shipment stores, so the control tower recognises a repeat (contracts.md, section 2).

Environment variables for dispatching (see `.env.example`):

```env
CONTROLTOWER_URL=http://localhost:3006/api   # in Docker Compose: http://controltower:3006/api
TRANSIT_DAYS=15
```
