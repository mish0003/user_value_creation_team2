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
| `GET` | `/api/purchase-orders/{po_number}` | Status of one purchase order: `status`, `eta`, `planned_dispatch_date`, `lines`, plus `shipments[]` for our detail page (`asn_number`, `status` `in_transit`/`in_customs`, `dispatched_at`, `eta`, `dispatch_notice_sent`, `customs_location`, `expected_release_date`, `lines`) | HK-08, US-HK-04 |
| `POST` | `/api/purchase-orders/{po_number}/dispatch` | The *Dispatch* button: ships every line in full and sends `po_dispatched` to the control tower | HK-03 |
| `POST` | `/api/purchase-orders/{po_number}/dispatch-notice` | The *Resend* button: sends `po_dispatched` again when the control tower was down | HK-03 |
| `POST` | `/api/purchase-orders/{po_number}/customs-hold` | The *Place on customs hold* button: holds the shipment at `customs_location` until `expected_release_date` and sends `customs_hold` to the control tower | HK-04 (US-HK-09) |
| `POST` | `/api/purchase-orders/{po_number}/customs-release` | The *Release from customs* button: puts the shipment back in transit and sends `customs_released` to the control tower | HK-04 (US-HK-10) |

Errors use the contract format (`meta` + `error`): `400 VALIDATION_ERROR` for a badly formatted `po_number` or a missing or wrong field, `404 NOT_FOUND` for an unknown one, `409 DUPLICATE` when a purchase order is received or dispatched twice, `409 INVALID_STATUS` when resending for one that is not dispatched, or for a customs hold or release that does not fit the shipment (not dispatched yet, already held, not held), `500 INTERNAL_ERROR` for anything else.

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

## Customs hold and release (US-HK-09, US-HK-10)

Requirement HK-04: *"A customs hold can be emulated with location and expected release date, and is pushed to the control tower."* Use cases *Report customs hold* and *Release customs hold*.

On the detail page of a dispatched purchase order (`/purchase-orders/PO-2026-000044`):

1. **Place on customs hold** (shipment `in_transit`): the supplier enters the customs location (1–100 characters) and the expected release date (today or later, in UTC). The shipment becomes `in_customs` and stores both fields.
2. **Release from customs** (shipment `in_customs`): the shipment goes back to `in_transit`, and the location and release date are cleared, because they only belong to an active hold (ERD legend).

The prototype ships a purchase order in one shipment (full dispatch), so both act on its newest shipment. A purchase order that is not dispatched yet, a hold on a shipment that is already held, or a release of one that is not held gives `409 INVALID_STATUS`. A missing location or a wrong or past date gives `400 VALIDATION_ERROR`.

Like a print breakdown, the change is **saved first** and then sent to the control tower (`POST {CONTROLTOWER_URL}/events`), which shows an alert for the held shipment and tells the low-stock alert of its SKUs that the replenishment is held (US-CT-05, see the control tower README). If the control tower cannot be reached, the change stays saved and the page shows a warning. There is no Resend for customs messages.

Request for a hold:

```json
{ "customs_location": "Port of Rotterdam", "expected_release_date": "2026-12-12" }
```

Both buttons answer `200` with the purchase order as `GET /api/purchase-orders/{po_number}` returns it, plus whether the control tower was told:

```json
{
  "meta": { "message_id": "…", "message_type": "customs_result", "source": "hongkong", "sent_at": "2026-12-08T10:00:00.120Z", "version": 1 },
  "data": {
    "purchase_order": { "po_number": "PO-2026-000044", "status": "dispatched", "shipments": [{ "asn_number": "ASN-000044", "status": "in_customs", "customs_location": "Port of Rotterdam", "expected_release_date": "2026-12-12", "…": "…" }], "…": "…" },
    "control_tower_notified": true,
    "warning": null
  }
}
```

Messages to the control tower (not in contracts.md v1.1 yet):

```json
{
  "meta": { "message_id": "…", "message_type": "customs_hold", "source": "hongkong", "sent_at": "2026-12-08T10:00:00.100Z", "version": 1 },
  "data": {
    "po_number": "PO-2026-000044",
    "asn_number": "ASN-000044",
    "lines": [{ "line_number": 1, "sku": "SKU02LW", "quantity": 300 }],
    "customs_location": "Port of Rotterdam",
    "expected_release_date": "2026-12-12",
    "held_at": "2026-12-08T10:00:00.000Z"
  }
}
```

```json
{
  "meta": { "message_id": "…", "message_type": "customs_released", "source": "hongkong", "sent_at": "2026-12-10T09:00:00.100Z", "version": 1 },
  "data": { "po_number": "PO-2026-000044", "asn_number": "ASN-000044", "lines": [{ "line_number": 1, "sku": "SKU02LW", "quantity": 300 }], "released_at": "2026-12-10T09:00:00.000Z" }
}
```
