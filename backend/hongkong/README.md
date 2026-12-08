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
| `POST` | `/api/purchase-orders` | A new purchase order from the warehouse; answers with the planned dispatch date | HK-01, HK-02 (US-HK-02) |
| `GET` | `/api/purchase-orders/{po_number}` | Status of one purchase order: `status`, `eta`, `planned_dispatch_date`, `lines` | HK-08 |
| `POST` | `/api/purchase-orders/{po_number}/dispatch` | The *Dispatch* button: ships every line in full and sends `po_dispatched` to the control tower | HK-03 |
| `POST` | `/api/purchase-orders/{po_number}/dispatch-notice` | The *Resend* button: sends `po_dispatched` again when the control tower was down | HK-03 |

Errors use the contract format (`meta` + `error`): `400 VALIDATION_ERROR` for a badly formatted `po_number` or a missing or wrong field, `404 NOT_FOUND` for an unknown one, `409 DUPLICATE` when a purchase order is received or dispatched twice, `409 INVALID_STATUS` when resending for one that is not dispatched, `500 INTERNAL_ERROR` for anything else.

`GET` answers include `dispatch_notice_sent`: `true` when the control tower got the dispatch notice, `false` when it still has to be resent, `null` while the purchase order is not dispatched.

## Receive purchase orders (US-HK-02)

The warehouse sends its purchase orders to `POST /api/purchase-orders` (contracts.md, section 5.4). Steps and rules follow the use case specification *Receive Purchase Order*:

1. The `meta` and `data` fields are checked. `meta.message_type` must be `create_purchase_order` and `meta.version` must be `1`. The `po_number` must look like `PO-2026-000045`, and the order needs at least one line. Every line needs a `line_number` of 1 or more that appears only once in the order, a `sku`, and a `quantity` above 0. A wrong field gives `400 VALIDATION_ERROR`, and `error.details` names each field, e.g. `data.lines.1.line_number`.
2. A `meta.message_id` or `po_number` that was received before gives `409 DUPLICATE` with the `po_number` in `error.details`. The warehouse can resend after a timeout without creating the order twice.
3. Planned dispatch date = date received + `lead_time_days` from the `settings` table. Without a settings row the default is 21 days (3 weeks, HK-05).
4. The order (status `received`), its lines and the `message_id` (`processed_messages`) are saved in one transaction. After an error nothing is saved, so the same message can be sent again.

The order then shows in the list on our page, and its status can be requested with `GET /api/purchase-orders/{po_number}`.

Request from the warehouse:

```json
{
  "meta": { "message_id": "7c1e4b2a-9d3f-4a8e-b6c5-2f1d0e9a8b7c", "message_type": "create_purchase_order", "source": "warehouse", "sent_at": "2026-12-03T02:00:00Z", "version": 1 },
  "data": {
    "po_number": "PO-2026-000047",
    "lines": [{ "line_number": 1, "sku": "SKU02LW", "quantity": 200 }, { "line_number": 2, "sku": "SKU03MP", "quantity": 50 }]
  }
}
```

Answer `201`, the order acknowledgement (HK-02):

```json
{
  "meta": { "message_id": "…", "message_type": "purchase_order_received", "source": "hongkong", "sent_at": "2026-12-03T02:00:00.120Z", "version": 1 },
  "data": { "po_number": "PO-2026-000047", "status": "received", "planned_dispatch_date": "2026-12-24" }
}
```

`planned_dispatch_date` is not in contracts.md v1.1 yet (the contract only has `data.status`). It is an extra field, so a sender that only reads `status` keeps working.

## Dispatch fewer units (US-HK-11)

Requirement HK-06: *"The supplier can dispatch fewer units than ordered (partial dispatch)."* A demo problem trigger.

Next to *Dispatch*, the list has a link *Dispatch fewer…* (`/purchase-orders/{po_number}/dispatch`). The supplier enters the units to ship per line and presses *Dispatch these quantities*. This uses the same endpoint as *Dispatch*, with an optional body:

```json
{ "lines": [{ "line_number": 2, "quantity": 60 }] }
```

- A line that is not listed ships in full. Without a body (the normal *Dispatch* button) every line ships in full, as before.
- Each listed line ships **1 to the ordered quantity**. A line number that is not on the purchase order, listed twice, or a quantity outside that range gives `400 VALIDATION_ERROR` with the field, e.g. `Line 2 (SKU01SB): ship 1 to 100 units`. Nothing is saved then.
- It is still **one shipment**, and the purchase order is `dispatched` afterwards. The missing units do not follow in a second shipment; the warehouse reorders them through its normal low-stock flow.
- In `po_dispatched`, a line that was shipped short also has `ordered_quantity` (an extra field, not in contracts.md v1.1). A full dispatch sends exactly the same message as before:

```json
"lines": [
  { "line_number": 1, "sku": "SKU02LW", "quantity": 200 },
  { "line_number": 2, "sku": "SKU01SB", "quantity": 60, "ordered_quantity": 100 }
]
```

The control tower shows the shortfall in the low-stock alert of that SKU: *"PO-2026-000045 was shipped short: 60 of 100 SKU01SB, reorder the missing 40"*.

## Dispatch (T20)

Pressing *Dispatch* on the Hong Kong page:

1. creates one shipment (`ASN-000045` for `PO-2026-000045`) with **every line in full**; to ship fewer units, see *Dispatch fewer units (US-HK-11)* below,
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
