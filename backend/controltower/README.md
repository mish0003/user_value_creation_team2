# Control Tower service

Sprint 1 tasks T15, T6f and T21. This service follows the shared Express, Prisma 7 and SQLite backend template in `backend/controltower/`, including its route/service separation, generated Prisma client, migrations, request logger and error middleware.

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

Run the gateway separately from `backend/api-gateway/` (port 3000). Run the standalone Control Tower frontend from `frontend/controltower/`: copy `.env.example` if needed, run `npm ci`, then `npm run dev`. Open `http://localhost:5176/`. With Docker Compose and Caddy, use `http://controltower.localhost/`.

The frontend calls `/controltower/api/...` through `VITE_GATEWAY_URL` (default `http://localhost:3000`). The gateway forwards those requests to this service on port 3006. All six partners have their own frontend; the old shared frontend on port 5173 is no longer used.

## Interface and integration

- `GET /health` retains the template probe with service and environment.
- `GET /api/health` returns `{ "status": "ok", "service": "controltower" }` for the shared skeleton convention.
- `GET /api/orders` returns the seven overview fields from contracts.md v1.1 section 5.5 in `data.orders[]`. The response also includes nullable `eta` and `delivered_at` delivery evidence. Metadata uses `message_id`, `message_type`, `source`, `sent_at` and `version: 1`.
- `POST /api/events` receives events from every partner (T21). See *Receiving events* below.
- `GET /api/events?source=dhl&order_number=ORD-2026-000123` returns the message feed, newest first. Both filters are optional. Each entry is `{ event_id, received_at, meta, data }`, where `meta` and `data` are the envelope exactly as the partner sent it.

The `Order` model uses camelCase Prisma fields mapped to snake_case SQLite columns. The route maps Prisma rows to the contract response. The dashboard loads on entry, refreshes every three seconds (`DASHBOARD_REFRESH_MS` in `frontend/controltower/src/lib/controltower/liveRefresh.ts`), so a pushed partner event is visible within 5 seconds without reloading (US-CT-25), and supports manual refresh, empty and unavailable states.

Status updates remain partner-driven: the `orders` table is filled only by `POST /api/events`. The order-detail endpoint (`GET /api/orders/{order_number}`) implements GetOrderStatus(orderId), including completed orders, all open exceptions, the last event by partner timestamp and the latest delivery ETA. Unknown orders return 404 NOT_FOUND; malformed identifiers return 400 VALIDATION_ERROR. Seeded orders without events have last_event: null. Open an order number from the dashboard to view its details. Coordinate future schema changes with event ingestion so both use the same projection.

## Receiving events

`POST /api/events` takes the envelope from contracts.md section 2, with `meta.message_type` set to an event type and source accepted by `src/lib/eventSchemas.ts` (order, printing, DHL, warehouse stock and Hong Kong customs events).

| Case | Answer |
| --- | --- |
| Valid, new event | `202` with `data.event_id` and `data.duplicate: false` |
| Same `meta.message_id` sent again | `202` with the original `event_id` and `data.duplicate: true`; nothing is stored or changed a second time |
| Unknown `message_type`, wrong `source` for the type, missing or wrong field | `400 VALIDATION_ERROR`; `error.details[].field` names the field, e.g. `data.order_number` |
| Event for an order the control tower does not know | `202`; stored in the feed, no order is created |

Every event is stored once in the `events` table, with the full envelope as JSON. The rules for updating `orders` live in `src/lib/projection.ts`:

- `order_created` creates the order with status `received_reserved`.
- `sent_to_print`, `printed`, `in_transit` and `delivered` set the status. The status only moves forward: a late event (e.g. `sent_to_print` after `in_transit`) is kept in the feed but does not move the status back.
- `responsible_partner` is the partner that has to act next: `received_reserved` → warehouse, `sent_to_print` → printing, `printed_ready` → dhl, `in_transit` → dhl, `delivered` → none.
- `delivery_failed` opens `failed_delivery`; the next `in_transit` or `delivered` closes it. It also moves `promised_delivery_date` to its `next_attempt_date` when that is later, unless the order is already delivered (US-CT-23); the web shop's My orders shows the new date within a minute. A resent `order_created` never moves the date back. `print_breakdown` opens `print_breakdown` on every affected order; `print_repaired` closes it.
- `last_update_at` is the `meta.sent_at` of the newest event for the order.
- `rejected_demand`, `po_dispatched`, `low_stock`, `low_stock_resolved` and `goods_received` only go to the feed. `print_started` updates `last_update_at`; final-leg `picked_up` also advances the order to `picked_up`. DHL events for upstream legs stay in the feed without advancing customer delivery.

### Low-stock alert (US-CT-03)

The warehouse sends two stock events. They are about a SKU, not an order, so they do not change `orders`. The dashboard turns them into one alert per SKU (`frontend/controltower/src/lib/controltower/stockAlerts.ts`):

- `low_stock` opens the alert, with a reorder task: order the SKU from the Hong Kong supplier (with the quantity, when `reorder_quantity` is sent). Urgency is High when nothing is available, otherwise Medium.
- `goods_received` with a line for that SKU, sent after the `low_stock`, closes it. A new `low_stock` opens it again.
- `low_stock_resolved` for that SKU, sent after the `low_stock`, closes it too: the stock is back at or above the reorder point without a goods receipt (a stock correction, a release or a lower reorder point in the warehouse).
- While the SKU stays below, the warehouse sends `low_stock` again when a warehouse action changes the numbers (e.g. a stock correction); the alert shows the newest one.
- If Hong Kong already dispatched that SKU (`po_dispatched`) and that purchase order has not been received yet, the next action is to register its goods receipt on arrival.
- If that shipment is held in customs (`customs_hold`, see below), the next action is to follow up with the Hong Kong supplier instead.

| `message_type` | Source | `data` fields |
| --- | --- | --- |
| `low_stock` | warehouse | `sku`, `available_quantity` (0 or more), `reorder_point`; optional `reorder_quantity` (1 or more). The first three are the fields proposed in the Sprint 1 report (warehouse use case Check & Reserve Stock). |
| `low_stock_resolved` | warehouse | `sku`, `available_quantity` (0 or more), `reorder_point` |
| `goods_received` | warehouse | `po_number`, `lines[]` (`line_number`, `sku`, `quantity`), `received_at` |

```json
{
  "meta": { "message_id": "6f1d2c3b-8e4a-4b7c-9d2e-1a3f5b7c9e01", "message_type": "low_stock", "source": "warehouse", "sent_at": "2026-12-02T10:00:00Z", "version": 1 },
  "data": { "sku": "SKU03MP", "available_quantity": 8, "reorder_point": 15, "reorder_quantity": 50 }
}
```

```json
{
  "meta": { "message_id": "0c9b8a7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d", "message_type": "goods_received", "source": "warehouse", "sent_at": "2026-12-18T10:30:00Z", "version": 1 },
  "data": {
    "po_number": "PO-2026-000046",
    "lines": [ { "line_number": 1, "sku": "SKU03MP", "quantity": 150 } ],
    "received_at": "2026-12-18T10:30:00Z"
  }
}
```

Example (sent by the warehouse):

```json
{
  "meta": {
    "message_id": "b3f1c2e4-7a9d-4c1e-9f0a-2d6e8b5c4a11",
    "message_type": "sent_to_print",
    "source": "warehouse",
    "sent_at": "2026-11-28T09:12:00Z",
    "version": 1
  },
  "data": { "order_number": "ORD-2026-000123" }
}
```

Inside Docker Compose, partners send to `http://controltower:3006/api/events`; outside Docker to `http://localhost:3006/api/events`.

### Customs holds from Hong Kong (US-CT-05)

Hong Kong sends two customs events (US-HK-09 and US-HK-10, requirement HK-04). They are not in contracts.md v1.1 yet (section 3 leaves "In customs" out), so the fields are listed here.

**Design (review of #253):** a customs hold is a supply problem, not an order problem. The warehouse only creates an order after it has reserved stock for every line, and rejects an order it has no stock for (`rejected_demand`). So no order in the control tower waits for a Hong Kong shipment, and a hold cannot delay one. Marking orders "In customs" would flag orders that are on time. Instead:

- Both events only go to the feed (source `hongkong`). No order changes, and no task is made.
- The dashboard shows one alert per held shipment until its `customs_released` arrives: shipment, purchase order, SKUs and quantities, location and expected release date. Responsible party: Hong Kong supplier. Urgency Medium; High once the expected release date has passed.
- The low-stock alert of a SKU whose replenishment is held says to follow up with the Hong Kong supplier (see US-CT-03 above). That is where a hold hurts: the stock stays low, and new orders for that SKU can be rejected.
- The exception state `in_customs` stays in the status model (requirement CT-06), but nothing sets it while the warehouse has no backorders.

| `message_type` | Source | `data` fields |
| --- | --- | --- |
| `customs_hold` | hongkong | `po_number`, `asn_number`, `lines[]` (`line_number`, `sku`, `quantity`), `customs_location`, `expected_release_date` (YYYY-MM-DD), `held_at` |
| `customs_released` | hongkong | `po_number`, `asn_number`, `lines[]` (`line_number`, `sku`, `quantity`), `released_at` |

```json
{
  "meta": { "message_id": "3a7c9e1b-5d2f-4b8a-9c6e-0f1a2b3c4d5e", "message_type": "customs_hold", "source": "hongkong", "sent_at": "2026-12-07T10:00:00Z", "version": 1 },
  "data": {
    "po_number": "PO-2026-000044",
    "asn_number": "ASN-000044",
    "lines": [ { "line_number": 1, "sku": "SKU02LW", "quantity": 300 } ],
    "customs_location": "Port of Rotterdam",
    "expected_release_date": "2026-12-12",
    "held_at": "2026-12-07T10:00:00Z"
  }
}
```

```json
{
  "meta": { "message_id": "8b2d4f6a-1c3e-4a5b-8d7f-9e0a1b2c3d4e", "message_type": "customs_released", "source": "hongkong", "sent_at": "2026-12-11T15:00:00Z", "version": 1 },
  "data": {
    "po_number": "PO-2026-000044",
    "asn_number": "ASN-000044",
    "lines": [ { "line_number": 1, "sku": "SKU02LW", "quantity": 300 } ],
    "released_at": "2026-12-11T15:00:00Z"
  }
}
```

## Checks

```sh
npm run type-check
npm test
npm run build
```

With the API running, `npm run test:api` checks the health probe and the order list, and sends a test order through `POST /api/events` (new event, repeated `message_id`, status change, unknown type, feed filter). Run `npm test`, `npm run check` and `npm run build` in `frontend/` for the shared application. Control Tower tests use the same Vitest route/service mocking pattern as Printing and DHL. Live migration and seeded-order checks verify the Prisma/SQLite integration.

## Customer contact (Sprint 3 S3-30)

The detail response includes nullable `data.contact`: `{name,email,phone}` from the newest webshop `order_created` event for that exact order. This is the account customer who placed the order, using the `contact` object added by S3-07. It is not the delivery recipient. Legacy orders without this object show an explicit unavailable message. The detail page shows the customer name and accessible email/phone actions. No contact fields are fabricated or backfilled from delivery addresses.
