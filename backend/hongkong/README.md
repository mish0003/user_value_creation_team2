# Hong Kong supplier service

REST API for the Hong Kong supplier (Novelty Goods Inc.). Port `3003`, with its own SQLite database. Reached through the gateway at `/hongkong/...` (the gateway strips the prefix).

Design in `products/`: use case diagram, use case specifications (*Receive Purchase Order*, *Dispatch Shipment*), activity diagram, DFD level 0, ERD and the API specification (`products/API_specifications/api-specification-hongkong.md`). Message format: `contracts.md`, section 5.4.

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
| `GET` | `/api/settings` | The replenishment lead time: `lead_time_days`, `default_lead_time_days` (21), `updated_at` (null while the default is used) | HK-05 (US-HK-08) |
| `PUT` | `/api/settings` | Change the lead time. Body `{ "lead_time_days": 14 }`, a whole number from 1 to 120 | HK-05 (US-HK-08) |
| `GET` | `/api/purchase-orders` | All purchase orders with their lines, newest first (for our own page) | HK-03 |
| `POST` | `/api/purchase-orders` | A new purchase order from the warehouse; answers with the planned dispatch date | HK-01, HK-02 (US-HK-02) |
| `GET` | `/api/purchase-orders/{po_number}` | Status of one purchase order: `status`, `eta`, `planned_dispatch_date`, `lines`, plus `shipments[]` for our detail page (`asn_number`, `status` `in_transit`/`in_customs`, `dispatched_at`, `eta`, `dispatch_notice_sent`, `customs_location`, `expected_release_date`, `lines`) | HK-08, US-HK-04 |
| `POST` | `/api/purchase-orders/{po_number}/dispatch` | The *Dispatch* button: ships every line in full and sends `po_dispatched` to the control tower | HK-03 |
| `POST` | `/api/purchase-orders/{po_number}/dispatch-notice` | The *Resend* button: sends the waiting outbox messages now instead of in 10 seconds (see *Outbox*) | HK-03, S3-17 |
| `POST` | `/api/purchase-orders/{po_number}/customs-hold` | The *Place on customs hold* button: holds the shipment at `customs_location` until `expected_release_date` and sends `customs_hold` to the control tower | HK-04 (US-HK-09) |
| `POST` | `/api/purchase-orders/{po_number}/customs-release` | The *Release from customs* button: puts the shipment back in transit and sends `customs_released` to the control tower | HK-04 (US-HK-10) |

Errors use the contract format (`meta` + `error`): `400 VALIDATION_ERROR` for a badly formatted `po_number` or a missing or wrong field, `404 NOT_FOUND` for an unknown one, `409 DUPLICATE` when a purchase order is received or dispatched twice, `409 INVALID_STATUS` when resending for one that is not dispatched, or for a customs hold or release that does not fit the shipment (not dispatched yet, already held, not held), `500 INTERNAL_ERROR` for anything else.

`GET` answers include `dispatch_notice_sent`: `true` when the control tower got the dispatch notice, `false` when it still has to be resent, `null` while the purchase order is not dispatched.

## Lead time setting (US-HK-08)

Requirement HK-05: *"Replenishment lead time is a configurable value (default 3 weeks)."*

The supplier changes the lead time on the page *Lead time setting* (`/settings`, linked above the purchase order list). It is stored in the one row of the `settings` table, which receiving a purchase order (step 3 below) and dispatching (US-HK-07) read. Without a row, the default of 21 days is used.

- Allowed: a whole number of days from 1 to 120. Anything else gives `400 VALIDATION_ERROR` with the field message, e.g. `lead_time_days must be at most 120`.
- The lead time is used twice: planned dispatch date = the day the purchase order arrives + lead time, and ETA at the warehouse = dispatch date + lead time (US-HK-07).
- A change applies to purchase orders that arrive **after** it, and to **every dispatch** after it, also of purchase orders that were already waiting to be dispatched. Planned dispatch dates and ETAs that were already sent to the warehouse stay the same.

```json
{
  "meta": { "message_id": "…", "message_type": "settings", "source": "hongkong", "sent_at": "2026-12-08T10:00:00.120Z", "version": 1 },
  "data": { "lead_time_days": 14, "default_lead_time_days": 21, "updated_at": "2026-12-08T10:00:00.000Z" }
}
```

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
2. sets the ETA at the warehouse to the dispatch date + the lead time from the settings page (US-HK-07, default 21 days),
3. marks the purchase order as `dispatched`,
4. saves `po_dispatched` for the control tower (contracts.md, section 6) in the outbox and sends it; it shows in the message feed:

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

Steps 1–4 and the DHL booking below are saved in **one transaction**, then both messages are sent right away. If the control tower cannot be reached, the purchase order **stays dispatched**, the page shows a warning, and the outbox sends the notice again every 10 seconds (see *Outbox*). *Resend* does not wait for that. The notice always has the **same `message_id`**, which the shipment stores, so the control tower recognises a repeat (contracts.md, section 2).

With the dispatch, Hong Kong books the transport with DHL through the outbox: `POST {DHL_URL}/api/bookings` (`create_booking`, as Printing sends it) with `order_number` = the PO number, `leg: "hk_to_warehouse"`, `product_type` (e.g. `Blanks: SKU02LW × 200, SKU01SB × 100`), `size: "L"`, `weight_kg` (an estimate of 0.5 kg per unit, because the Hong Kong data has no weights) and the pickup (Hong Kong supplier) and delivery (warehouse) addresses. The shipment then shows up in DHL under the PO number. If DHL cannot be reached or refuses, the purchase order stays dispatched, the page shows a warning and the outbox sends the booking again. Without `DHL_URL` nothing is booked. DHL accepts PO numbers and the leg from Mees's DHL multi-leg PR on.

Environment variables for dispatching (see `.env.example`):

```env
CONTROLTOWER_URL=http://localhost:3006/api   # in Docker Compose: http://controltower:3006/api
DHL_URL=http://localhost:3005                 # in Docker Compose: http://dhl:3005; with or without /api
```

## Outbox (S3-17)

Every message Hong Kong sends is **saved first** in the table `outbox_messages`, in the same transaction as the change it is about, and then sent: `po_dispatched`, `customs_hold` and `customs_released` to the control tower, and `create_booking` to DHL. It is the same outbox as the web shop and DHL have (`src/services/OutboxService.ts` is a copy of DHL's).

- A message that could not be delivered keeps `sent_at` empty and is **sent again every 10 seconds**, and straight away when the service starts, until the partner has it. `attempts` and `last_error` show what happened.
- The saved message is sent unchanged, so a retry has the **same `meta.message_id`**. The control tower recognises a `message_id` it has seen and changes nothing (`202` with `duplicate: true`); a `409` also counts as delivered (contracts.md, section 2).
- DHL does not check `message_id` and would book the transport twice. So before a `create_booking` goes out, Hong Kong asks DHL `GET /api/shipments?order_number={po_number}&leg=hk_to_warehouse`; when DHL already has the booking, the message counts as delivered.
- A sender **claims** a message (`claimed_until`) before it sends it, in one SQL update that only succeeds when the message is unsent and nobody holds it. So the retry timer and a *Resend* click never send the same message at the same moment. A claim lasts 30 seconds, longer than the 5 second timeout, so it only runs out when the service stopped while sending.
- When `po_dispatched` arrives (right away or on a retry), the shipment is marked: `dispatch_notice_sent` becomes `true` on the page.

## Customs hold and release (US-HK-09, US-HK-10)

Requirement HK-04: *"A customs hold can be emulated with location and expected release date, and is pushed to the control tower."* Use cases *Report customs hold* and *Release customs hold*.

On the detail page of a dispatched purchase order (`/purchase-orders/PO-2026-000044`):

1. **Place on customs hold** (shipment `in_transit`): the supplier enters the customs location (1–100 characters) and the expected release date (today or later, in UTC). The shipment becomes `in_customs` and stores both fields.
2. **Release from customs** (shipment `in_customs`): the shipment goes back to `in_transit`, and the location and release date are cleared, because they only belong to an active hold (ERD legend).

The prototype ships a purchase order in one shipment, also after a partial dispatch (US-HK-11), so both act on its newest shipment and send the quantities that were actually shipped. A purchase order that is not dispatched yet, a hold on a shipment that is already held, or a release of one that is not held gives `409 INVALID_STATUS`. A missing location or a wrong or past date gives `400 VALIDATION_ERROR`.

Like a print breakdown, the change is **saved first** and then sent to the control tower (`POST {CONTROLTOWER_URL}/events`), which shows an alert for the held shipment and tells the low-stock alert of its SKUs that the replenishment is held (US-CT-05, see the control tower README). The message is saved in the outbox in the same transaction as the change. If the control tower cannot be reached, the change stays saved, the page shows a warning, and the outbox sends the message again every 10 seconds (see *Outbox*).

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
