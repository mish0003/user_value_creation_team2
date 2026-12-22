# Warehouse Service

The REST API of the warehouse partner in the GIFTS-4-U control tower. It keeps the stock per SKU in its own SQLite database, reserves stock for web shop orders (all lines or none), and sends the blanks of an order to print.

Built with Node.js 24, Express, Prisma 7, TypeScript and SQLite. Ports, paths and the JSON format follow `contracts.md`.

## Quick start

```bash
# Create your local environment file (port 3002, SQLite in ./data, URLs of the control tower, DHL and Hong Kong)
cp .env.example .env

# Install the packages; this also generates the Prisma client
npm install

# Create or update the database (inventory, reservations, stock_movements, purchase orders, alerts)
npm run prisma:migrate

# Add the demo stock, reservations and purchase orders
npm run prisma:seed

# Start the API with hot reload
npm run dev
```

The API runs on `http://localhost:3002`. Try `http://localhost:3002/api/products` in the browser.

## API

All paths start with `/api`. Requests and answers use the `meta` / `data` format from `contracts.md`.

### For other services (contracts.md, section 5.1)

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/products` | Product list with the available quantity per SKU; only SKUs on the client's fixed product list (WH-13, US-WH-12) |
| GET | `/api/stock/availability?sku=SKU02LW&quantity=5` | Check availability; reserves nothing; `404` for a SKU that is not on the product list (WH-03) |
| POST | `/api/reservations` | Reserve stock for an order: all lines together, or none (WH-04) |
| DELETE | `/api/reservations/{reservation_ref}` | Release a reservation; `204` without a body (WH-04). Also used by the *Release* button on the warehouse page (US-WH-06) |
| GET | `/api/reservations?order_number=ORD-2026-000123` | Reservation status of an order, per line `reserved`, `picked` or `released` (WH-15, US-WH-14); the control tower's order page asks it with *Check reservation* |

### For our own page

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/stock` | Full stock picture: stock per location (Middelburg, in transit, Hong Kong), total owned (US-WH-03), reserved, available, re-order point, on the product list or not |
| GET | `/api/reservations` | All reservations (without `order_number`) |
| GET | `/api/alerts?open=true` | Warehouse alerts, e.g. open low-stock alerts (US-WH-07) |
| PUT | `/api/stock/{sku}/reorder-settings` | New reorder point and reorder quantity from the control tower (US-WH-16, US-CT-04); supervisor only |
| POST | `/api/stock/corrections` | Stock correction for the demo (US-WH-15): set the stock on hand of one SKU |
| GET | `/api/purchase-orders?open=true` | Purchase orders to Hong Kong with their lines; `open=true` leaves out the received ones (US-WH-09) |
| POST | `/api/purchase-orders/{po_number}/arrived` | Marks a purchase order as `ARRIVED`. Made for DHL, but DHL does not call it yet |
| POST | `/api/purchase-orders` | A purchase order made by hand: one SKU and a quantity, sent to Hong Kong (S3-12) |
| POST | `/api/purchase-orders/{po_number}/receipt` | Goods receipt from Hong Kong (WH-08, US-WH-09) |
| POST | `/api/orders/{order_number}/sent-to-print` | The *Sent to print* button (T17, WH-09, US-WH-10); the page asks to confirm the pick first |
| GET | `/health` | Health check |

### Product list (US-WH-12)

The web shop only shows, checks and reserves SKUs from the client's fixed product list (WH-01, WH-13):

- Which SKUs are on the list is stored per product in the database: `inventory.on_product_list`. Nothing about the list is written in the code, so the list can change by changing the data.
- A new product starts off the list (`false`), so it never reaches the shop by accident. The seed puts the 4 demo SKUs on the list.
- `GET /api/products` leaves out every SKU that is not on the list.
- `GET /api/stock/availability` answers `404 NOT_FOUND`, and `POST /api/reservations` answers `400 VALIDATION_ERROR`, for a SKU that is not on the list.
- The warehouse page still shows every SKU, with *Not sold in the web shop* at the SKUs that are not on the list, so the warehouse sees what the shop hides.

### Low-stock message (US-WH-07)

When the available stock of a SKU drops below its reorder point, the warehouse sends the `low_stock` event to the control tower (WH-05). The control tower turns it into a low-stock alert with a reorder task (US-CT-03).

```json
"meta": { "message_type": "low_stock", "source": "warehouse", "…": "…" },
"data": { "sku": "SKU02LW", "available_quantity": 19, "reorder_point": 20, "reorder_quantity": 200 }
```

- **Once per drop, not after every order:** the warehouse saves a `LOW_STOCK` alert in `warehouse_alerts`. While that alert is open, no new message is sent. When the available stock is back at or above the reorder point (e.g. after a release), the alert is resolved, so the next drop is reported again.
- **Back again:** when the alert is resolved, the warehouse sends `low_stock_resolved` (`sku`, `available_quantity`, `reorder_point`), so the control tower closes its alert too, also without a goods receipt (a stock correction, a release, a lower reorder point).
- **Current numbers:** while a SKU stays below, a warehouse action that changes its numbers (stock correction, reorder settings, goods receipt) updates the alert and sends `low_stock` again. Web shop orders don't, so they still give one message per drop.
- **The web shop never waits:** the check runs right after the reservation's answer is sent.
- **Control tower down:** the alert is still saved, so the drop is recorded and not reported again for every order. The message waits in the outbox and is sent again every 10 seconds until the control tower accepts it.
- The warehouse page shows *Control tower alerted* next to *Below reorder point*.
- The seed has no alert. SKU03MP starts below its reorder point, so its first stock check opens one.

### Stock correction (US-WH-15)

For the demo: *Correct* on a stock row of the warehouse page sets the stock on hand in Middelburg of one SKU to a counted quantity (WH-16), to show a stock shortage on the dashboard.

```json
"meta": { "message_type": "stock_correction", "…": "…" },
"data": { "sku": "SKU01MW", "quantity_on_hand": 5, "operator_id": "Jan de Vries" }
```

- **The quantity replaces the stock on hand** in Middelburg, like a recount of the shelf. Available stock follows from it (on hand − reserved). `0` is allowed.
- **Not below the reserved stock:** those blanks are promised to orders, so `409 INSUFFICIENT_STOCK` refuses it and nothing changes.
- **Every change is explained:** an `ADJUSTMENT` stock movement saves the difference (e.g. `-20`) and the name typed on the page.
- **Low-stock message:** right after the correction, the low-stock check from US-WH-07 runs. When the available stock drops below the reorder point, the control tower gets `low_stock` (once per drop, like after an order). Correcting back up resolves the alert.
- **Shown immediately:** the answer contains the corrected stock row, which the page puts in the overview straight away. `low_stock_message_sent` says whether the control tower was told; `warning` is set when the stock was corrected but the control tower or the check failed.
- Only SKUs on the product list can be corrected (`404 NOT_FOUND` otherwise).

### Reorder settings from the control tower (US-WH-16, US-CT-04)

A supervisor changes the reorder point and reorder quantity of a SKU on the control tower's *Reorder settings* page (`frontend/controltower`, `/reorder-settings`). The page sends them through the API gateway:

```json
"meta": { "message_type": "reorder_settings", "source": "controltower", "…": "…" },
"data": { "reorder_point": 20, "reorder_quantity": 80, "role": "supervisor" }
```

- **Supervisor only:** there is no control tower login (US-CT-26 was dropped), so the page has an *Operator / Supervisor* switch and sends the chosen `role`. The warehouse refuses anything but `supervisor` with `403 FORBIDDEN`. This demonstrates the rule; it is not real security.
- **Used straight away:** after saving, the low-stock check from US-WH-07 runs with the new values. A reorder point above the available stock opens a low-stock alert and sends `low_stock` (with the new reorder quantity); a lower one resolves it.
- `reorder_point` is 0 or more (0: never re-order), `reorder_quantity` is 1 or more. Only SKUs on the product list (`404 NOT_FOUND` otherwise).
- The answer contains the updated stock row, `low_stock_message_sent` and `warning`, like the stock correction.

### Purchase order by hand (S3-12)

*Order* on a stock row opens a small form under that row, filled in with the SKU's reorder quantity. *Send to Hong Kong* posts:

```json
"data": { "sku": "SKU03MP", "quantity": 150 }
```

- **Saved first:** in one transaction the warehouse gives it the next number of the year (e.g. `PO-2026-000047`), saves it as `PENDING` with trigger `MANUAL_OVERRIDE` and one line, adds the quantity to `quantity_hong_kong` (ordered, still at the supplier), and saves `create_purchase_order` for Hong Kong in the outbox.
- **Sent to Hong Kong:** the message goes to Hong Kong's `POST /api/purchase-orders` (contracts.md 5.4). When Hong Kong accepts it, the purchase order becomes `SENT_TO_SUPPLIER`; until then it stays `PENDING` and the goods receipt form marks it *(waiting for Hong Kong)*. The answer is `201` with the purchase order, `hong_kong_notified` and `warning`.
- Only SKUs on the product list (`404 NOT_FOUND` otherwise); the quantity is a whole number from 1 to 100,000 (`400 VALIDATION_ERROR`).
- It shows in Hong Kong's list and under *Goods receipt*, like the purchase orders from the demo data.

```json
"meta": { "message_type": "create_purchase_order", "source": "warehouse", "…": "…" },
"data": { "po_number": "PO-2026-000047", "lines": [ { "line_number": 1, "sku": "SKU03MP", "quantity": 150 } ] }
```

### Outbox and retry (S3-13)

Every message the warehouse sends is copied from the web shop's outbox: `low_stock`, `low_stock_resolved`, `goods_received` and `sent_to_print` to the control tower, `create_booking` to DHL and `create_purchase_order` to Hong Kong.

- **Saved first:** the message is saved in `outbox_messages` in the same database transaction as the change it reports, so a saved change always has its message, and a message never exists without its change.
- **Sent right away, then retried:** after saving, the message is sent. When the partner cannot be reached, it stays in the outbox and is sent again every 10 seconds (also after a restart) until the partner accepts it. The page shows a warning that ends with *the warehouse keeps trying*.
- **Never processed twice:** every retry sends the same envelope with the same `meta.message_id`, so the partner can see a repeat; a `409` answer counts as delivered. Before sending, the warehouse claims the message in one SQL statement, so the retry timer and a new request never send the same message at the same moment.
- **In order:** when a message to a partner fails, the later messages to that partner wait for the next round. So the control tower never gets `low_stock_resolved` before the `low_stock` it closes.

### Goods receipt from Hong Kong (US-WH-09)

When a shipment from Hong Kong arrives, the *Goods receipt* form on the warehouse page registers it (WH-08): choose the open purchase order, its lines appear with the ordered quantity filled in, change what arrived differently, then *Register receipt*.

```json
"meta": { "message_type": "goods_receipt", "…": "…" },
"data": { "lines": [ { "line_number": 1, "sku": "SKU03MP", "quantity": 150 } ], "operator_id": "Jan de Vries" }
```

- **Stock goes up:** per line, `quantity_on_hand` in Middelburg (and so the available stock) goes up by the received quantity. The same amount comes off `quantity_in_transit` first, then `quantity_hong_kong` (when Hong Kong's dispatch was not known yet), never below 0. A `RECEIPT` stock movement with the purchase order and the name typed on the page explains it, and `received_quantity` is filled.
- **Control tower:** after the receipt, the control tower gets `goods_received`, which closes its low-stock alert for those SKUs (US-CT-03). When the control tower cannot be reached, the receipt stays registered, the page shows a warning and the outbox keeps sending `goods_received` until it arrives.

  ```json
  "meta": { "message_type": "goods_received", "source": "warehouse", "…": "…" },
  "data": { "po_number": "PO-2026-000046", "lines": [ { "line_number": 1, "sku": "SKU03MP", "quantity": 150 } ], "received_at": "2026-12-02T10:30:00.000Z" }
  ```

- **Every line of the purchase order** needs a received quantity, for the SKU on that line; `0` when nothing of it arrived (that line is left out of `goods_received`). At least one line must be 1 or more.
- **More or less than ordered** is still booked, and saves a `QUANTITY_MISMATCH` alert (warehouse ERD).
- **Once:** the purchase order becomes `RECEIVED`; receiving it again gives `409 DUPLICATE`.
- **Arrived:** `POST /api/purchase-orders/{po_number}/arrived` is ready for DHL to call when it delivers a Hong Kong shipment at the warehouse (leg `hk_to_warehouse`), but DHL does not call it yet (body optional, e.g. `{ "data": { "shipment_id": "SHP-000301" } }`). The purchase order becomes `ARRIVED` and the form marks it *(arrived)*. Calling it twice changes nothing; a received purchase order gives `409 INVALID_STATUS`. Every open purchase order shows in the form, so the goods can be received without this step.
- The low-stock check from US-WH-07 runs afterwards, so a SKU that is back above its reorder point loses its low-stock alert.

### Reserve stock

```json
POST /api/reservations
{
  "meta": { "message_type": "create_reservation", "source": "webshop", "…": "…" },
  "data": {
    "order_number": "ORD-2026-000123",
    "lines": [ { "line_number": 1, "sku": "SKU02LW", "quantity": 2 } ]
  }
}
```

Answer `201`:

```json
{
  "meta": { "message_type": "reservation_created", "source": "warehouse", "…": "…" },
  "data": {
    "order_number": "ORD-2026-000123",
    "reservations": [ { "line_number": 1, "reservation_ref": "RES-000005", "sku": "SKU02LW", "quantity": 2 } ]
  }
}
```

Rules (use case specification *Check & reserve stock for order*):

- **No split orders:** if any SKU is short, the whole order is rejected with `409 INSUFFICIENT_STOCK` and nothing is reserved. `details` lists `sku`, `requested` and `available` per short SKU, which the web shop needs for `rejected_demand`.
- Lines with the same SKU are added together first: lines of 5 and 1 mugs need 6 mugs.
- Everything happens in one database transaction, so no other order can take the stock between the check and the update.
- An order is reserved once; a second request for the same `order_number` gets `409 DUPLICATE`.

### Sent to print

`POST /api/orders/ORD-2026-000101/sent-to-print`, with an optional body `{ "data": { "operator_id": "Jan de Vries" } }`:

1. In one transaction, every `reserved` line of the order becomes `picked`. A `SHIPMENT` stock movement is written, and `quantity_on_hand` and `quantity_reserved` go down by the same amount.
2. Then DHL gets **one booking for the order's blanks** (`POST /api/bookings`, contracts.md 5.3) with `leg: "warehouse_to_printing"`, and the control tower gets the `sent_to_print` event (`POST /api/events`). When DHL marks that parcel *Delivered*, **DHL tells printing** the blanks are ready (`blanks_ready`); the warehouse no longer calls printing itself.

```json
"meta": { "message_type": "create_booking", "source": "warehouse", "…": "…" },
"data": {
  "order_number": "ORD-2026-000101",
  "leg": "warehouse_to_printing",
  "product_type": "Mug",
  "size": "L",
  "weight_kg": 0.9
}
```

- `product_type` and `size` name every product and size of the order once (e.g. `Mug, Stuffed animal` and `L, S`).
- `weight_kg` = quantity × the weight of one blank (`inventory.weight_grams`), added up. A product without a weight is reported instead of guessed: DHL is then not booked and the answer says why.
- No addresses: DHL has the warehouse and print service addresses for the `warehouse_to_printing` leg predefined.

When DHL or the control tower cannot be reached, the blanks **stay picked**, and the answer has a warning:

```json
"data": {
  "order_number": "ORD-2026-000101",
  "reservations": [ { "line_number": 1, "status": "picked", "…": "…" } ],
  "dhl_booked": false,
  "dhl_shipment_id": null,
  "control_tower_notified": true,
  "warning": "Blanks picked, but DHL is not booked yet (fetch failed); the warehouse keeps trying"
}
```

### Errors

Errors use `meta` + `error` instead of `data`:

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Missing or wrong field, e.g. a SKU that is not like SKU02LW, a wrong order number, quantity 0, a line number twice, an unknown SKU in an order |
| 403 | `FORBIDDEN` | Reorder settings changed without the supervisor role |
| 404 | `NOT_FOUND` | Unknown SKU, reservation, order or purchase order |
| 409 | `INSUFFICIENT_STOCK` | Not enough stock; `details` lists the shortage per SKU. Also a stock correction below the reserved stock |
| 409 | `DUPLICATE` | Order already reserved, or already sent to print, or purchase order already received |
| 409 | `INVALID_STATUS` | Releasing a line that was already sent to print, sending an order to print when all its lines were released, or marking a received purchase order as arrived |
| 500 | `INTERNAL_ERROR` | Anything unexpected |

## Database

The seven tables from the warehouse ERD (`products/ERD/entity-relationship-diagram-warehouse.md`):

| Table | Holds |
| --- | --- |
| `inventory` | One row per SKU: price, `weight_grams` (one blank, for the DHL booking), `on_product_list`, stock per location (`quantity_on_hand` in Middelburg, `quantity_in_transit`, `quantity_hong_kong`), `quantity_reserved`, `reorder_point`, `reorder_quantity` |
| `reservations` | One row per reserved order line: `reservation_ref` (unique), `order_number` + `line_number` (unique together), `stock_id`, `quantity`, `status` (`reserved`, `picked`, `released`) |
| `warehouse_alerts` | Problems the warehouse reports: `alert_type` (`LOW_STOCK`, `QUANTITY_MISMATCH`), `severity`, `message`, `is_resolved`, `stock_id` |
| `stock_movements` | Every change to the stock on hand: `movement_type` (`RECEIPT`, `SHIPMENT`, `ADJUSTMENT`), `quantity_change`, `order_number`, `replenishment_id` (for a receipt), `operator_id` |
| `replenishment_orders` | Purchase orders to Hong Kong: `po_number` (unique), `trigger_type` (`MANUAL_OVERRIDE`), `status` (`PENDING`, `SENT_TO_SUPPLIER`, `ARRIVED`, `RECEIVED`), `expected_delivery`. `AUTO_ROP` and `IN_TRANSIT` only exist in the demo data |
| `replenishment_order_lines` | One SKU per purchase order line: `line_number` (unique per purchase order), `stock_id`, `requested_quantity`, `received_quantity` (empty until the goods arrive) |
| `outbox_messages` | Messages to other services, saved first and sent afterwards (S3-13): `target` (`controltower`, `dhl`, `hongkong`), `message_type`, `payload` (the full envelope), `attempts`, `last_error`, `sent_at` (empty until delivered), `claimed_until` |

Available to promise = `quantity_on_hand − quantity_reserved`. Quantity owned = `quantity_on_hand + quantity_in_transit + quantity_hong_kong` (WH-02, US-WH-03). Both are calculated, not stored.

The Prisma client is generated into `src/generated/prisma` and is not committed. Run `npm run prisma:generate` after changing `prisma/schema.prisma`.

## Demo data

| SKU | Product | Size | Colour | Price | On hand | Reserved | In transit | Hong Kong | Re-order point |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SKU01SB | Stuffed animal | S | Brown | € 14,95 | 30 | 0 | 0 | 100 | 10 |
| SKU01MW | Stuffed animal | M | White | € 19,95 | 25 | 0 | 0 | 0 | 10 |
| SKU02LW | Mug | L | White | € 12,95 | 40 | 2 | 300 | 200 | 20 |
| SKU03MP | T-shirt | M | Pink | € 17,95 | 8 | 0 | 0 | 150 | 15 |

Reservations for the orders in the web shop, printing and DHL seeds:

| Order | Lines | Status | Why |
| --- | --- | --- | --- |
| ORD-2026-000101 | SKU02LW × 2 | reserved | Printing waits for the blanks: use the *Sent to print* button |
| ORD-2026-000102 | SKU02LW × 5, SKU02LW × 1 | picked | Printing already has the blanks |
| ORD-2026-000103 | SKU01MW × 1 | picked | Already delivered by DHL |

Purchase orders to Hong Kong, the same ones as in the Hong Kong seed (do not change them: the control tower closes its low-stock alert when their `goods_received` arrives). In transit and Hong Kong above match them:

| Purchase order | Lines | Status |
| --- | --- | --- |
| PO-2026-000044 | SKU02LW × 300 | `IN_TRANSIT` (dispatched by Hong Kong, expected 2026-12-08) |
| PO-2026-000045 | SKU02LW × 200, SKU01SB × 100 | `SENT_TO_SUPPLIER` |
| PO-2026-000046 | SKU03MP × 150 | `SENT_TO_SUPPLIER` |

SKU03MP starts below its re-order point, for the low-stock demo. Receiving PO-2026-000046 brings it back above.

## Project structure

```text
src/
├── app.ts                    # Builds the Express app: middleware, routes, error handler
├── server.ts                 # Starts the app on port 3002
├── lib/
│   ├── prisma.ts             # Shared Prisma client (SQLite)
│   ├── messages.ts           # Builds the "meta" section of every message
│   ├── errors.ts             # AppError: an expected error with a status and a contract error code
│   ├── partners.ts           # URLs of the control tower, DHL and Hong Kong (from environment variables)
│   ├── blanksShipment.ts     # Business rules: one DHL parcel per order, its products, sizes and weight
│   ├── orderNumber.ts        # Business rule: ORD-2026-000123
│   ├── reservations.ts       # Business rule: RES-000001
│   ├── productList.ts        # Business rule: only SKUs on the fixed product list (US-WH-12)
│   ├── sku.ts                # Business rule: SKU format SKU + product number + size + colour (US-WH-02)
│   ├── lowStock.ts           # Business rule: one low-stock message per drop below the reorder point (US-WH-07)
│   ├── stockCorrection.ts    # Business rule: a stock correction never goes below the reserved stock (US-WH-15)
│   ├── goodsReceipt.ts       # Business rules: received stock comes off in transit, then Hong Kong; quantity mismatch (US-WH-09)
│   ├── poNumber.ts           # Business rule: PO-2026-000045
│   ├── roles.ts              # Business rule: only a supervisor changes the reorder settings (US-CT-04)
│   └── stock.ts              # Business rules: available to promise, shortfall, re-order point, shortages (no split orders)
├── middleware/
│   ├── errorHandling.ts      # Turns errors into the contract error format
│   └── requestLogger.ts      # Logs every request
├── routes/
│   ├── products.ts           # GET /api/products
│   ├── stock.ts              # GET /api/stock, GET /api/stock/availability, POST /api/stock/corrections, PUT /api/stock/{sku}/reorder-settings
│   ├── reservations.ts       # POST, GET, DELETE /api/reservations
│   ├── orders.ts             # POST /api/orders/{order_number}/sent-to-print
│   ├── alerts.ts             # GET /api/alerts
│   └── purchaseOrders.ts     # GET and POST /api/purchase-orders, POST /api/purchase-orders/{po_number}/arrived and /receipt
├── services/
│   ├── InventoryService.ts   # Reads the stock
│   ├── ReservationService.ts # Reserve, release, Sent to print (database transactions)
│   ├── StockAlertService.ts  # Low-stock check: open or resolve the alert, send low_stock (US-WH-07)
│   ├── StockCorrectionService.ts # Stock correction with an ADJUSTMENT movement (US-WH-15)
│   ├── PurchaseOrderService.ts # Purchase orders by hand (S3-12) and the goods receipt, send goods_received (US-WH-09)
│   ├── ReorderSettingsService.ts # New reorder point and quantity from the control tower (US-WH-16)
│   ├── OutboxService.ts      # Outbox: send, retry every 10 seconds, claim, keep the order per partner (S3-13)
│   ├── partnerClients.ts     # The message fields for DHL, the control tower and Hong Kong, and postEnvelope
│   └── index.ts
└── types/
    └── index.ts              # API shapes

prisma/
├── schema.prisma             # inventory (with on_product_list), reservations, stock_movements, warehouse_alerts, replenishment_orders, replenishment_order_lines, outbox_messages
├── seed.ts                   # Demo stock, reservations and purchase orders
└── migrations/

tests/                        # Vitest unit tests
data/                         # Local SQLite database (not committed)
test-api.js                   # Smoke test against a running API (npm run test:api)
```

## Scripts

```bash
npm run dev              # Start with hot reload
npm run build            # Compile TypeScript to dist/
npm start                # Run the compiled build
npm run type-check       # Check the types without building
npm test                 # Unit tests with Vitest (no running API or database needed)
npm run test:api         # Smoke test (the API must be running)

npm run prisma:migrate   # Create or update the database
npm run prisma:seed      # Replace all data with the demo data
npm run prisma:generate  # Regenerate the Prisma client
npm run prisma:studio    # Look at the database in the browser
```

## Unit tests

`npm test` runs the Vitest tests in `tests/`:

- `lowStock.test.ts` – business rule: one low-stock message per drop below the reorder point (US-WH-07)
- `StockAlertService.test.ts` – the low-stock check: opens the alert and sends `low_stock`, nothing while open, resolves when back above, control tower down
- `stockCorrection.test.ts` – business rule: a stock correction never goes below the reserved stock (US-WH-15)
- `StockCorrectionService.test.ts` – the stock correction: new quantity and `ADJUSTMENT` movement, nothing when unchanged, refused below reserved, unknown or unlisted SKU
- `roles.test.ts` – business rule: only a supervisor changes the reorder settings (US-CT-04)
- `ReorderSettingsService.test.ts` – saves the new reorder point and quantity; unknown or unlisted SKU (US-WH-16)
- `goodsReceipt.test.ts` – business rules: received stock comes off in transit, then Hong Kong; quantity mismatch; the `PO-2026-000045` format and the next number (US-WH-09, S3-12)
- `PurchaseOrderService.test.ts` – the goods receipt: stock per location, `RECEIPT` movement, `RECEIVED`, `goods_received`, quantity mismatch alert, a line with 0, control tower down, unknown / already received purchase order, missing or wrong lines
- `purchaseOrders.test.ts` – `GET /api/purchase-orders` and `POST /api/purchase-orders/{po_number}/receipt`: answers and `400` / `409` errors
- `sku.test.ts` – business rule: the SKU format, e.g. SKU02LW (WH-01, US-WH-02)
- `productList.test.ts` – business rule: only SKUs on the client's fixed product list reach the web shop (US-WH-12)
- `stock.test.ts` – business rules: available to promise, quantity owned (US-WH-03), shortfall (US-WH-04), re-order point, shortages per SKU (the same SKU on two lines is added together)
- `reservationRules.test.ts` – the `RES-000001` and `ORD-2026-000123` formats
- `ReservationService.test.ts` – reserve all lines or none, duplicate order, unknown SKU, release, *Sent to print* (stock movement, the DHL booking, a partner that is down, a product without a weight)
- `partnerClients.test.ts` – `postEnvelope`: the stored envelope is sent unchanged, `409` counts as delivered, errors are returned
- `OutboxService.test.ts` – the outbox: the partner URLs, sent and marked, failed and kept, older messages first, later ones wait after a failure, the claim, `SENT_TO_SUPPLIER` once Hong Kong accepted a purchase order, the retry timer (S3-13)
- `blanksShipment.test.ts` – business rules for the DHL parcel (weight, products, sizes)
- `reservations.test.ts` – every T17 endpoint, the stock correction and the reorder settings (`403` for an operator): answers and `400` / `404` / `409` errors in the contract format
- `products.test.ts` – `GET /api/products`, including leaving out SKUs that are not on the product list

The tests replace the database and the partners with fakes, so they always give the same result. In VS Code, the Vitest extension shows the tests in the Testing panel.

`npm run test:api` runs the whole flow against the running API: stock, the product list (only listed SKUs), availability, reserve, duplicate, insufficient stock, release, *Sent to print* and *Sent to print* twice. For US-WH-05 it also proves against the real database that reserved stock is no longer available (and is available again after release), that a two-line order gets a reservation reference per line, and that one short line reserves none of the lines. For US-WH-07 it proves that dropping below the reorder point opens one alert, another order while below opens no second one, and going back above resolves it. For US-WH-15 it proves that a stock correction shows the new quantity at once and opens the low-stock alert, that a correction below the reserved stock is refused, and that correcting back up resolves the alert. For US-WH-16 it proves that an operator is refused, that a new reorder point is saved and immediately opens the low-stock alert, and that the old values back resolve it. For US-WH-09 it receives an open purchase order and proves that Middelburg and available stock go up by the received quantity while total owned stays the same, that the purchase order is then received, and that receiving it twice or receiving an unknown one is refused; each run receives one purchase order, so reseed after three runs. For US-WH-03 it checks that total owned is the three locations added up. For US-WH-02 it checks that every SKU in the database follows the SKU format. Marking an open purchase order as arrived is checked too. For S3-12 it makes a purchase order by hand and proves that it shows under goods receipt and raises the stock in Hong Kong, and that a SKU off the product list or a quantity of 0 is refused. For US-WH-10 it proves that *Sent to print* deducts the picked quantity from both on hand and reserved. It uses new order numbers on every run, so it can be repeated without a new seed.

## Environment variables

Copy `.env.example` to `.env`. `.env` is not committed.

```env
DATABASE_URL="file:./data/database.sqlite"
PORT=3002
NODE_ENV=development
CONTROLTOWER_URL=http://localhost:3006/api
DHL_URL=http://localhost:3005/api
HONGKONG_URL=http://localhost:3003/api
```

In Docker Compose, `docker-compose.yml` sets `CONTROLTOWER_URL`, `DHL_URL` and `HONGKONG_URL` to the service names (`http://controltower:3006/api`, `http://dhl:3005/api`, `http://hongkong:3003/api`).

## Docker

```bash
docker build -t warehouse .
docker run -p 3002:3002 \
  -e DATABASE_URL=file:/data/database.sqlite \
  -e PORT=3002 \
  -e SEED_DATABASE=true \
  -v $(pwd)/data:/data \
  warehouse
```

`entrypoint.sh` runs the migrations on start. With `SEED_DATABASE=true` it also runs the seed, which **replaces all data** with the demo data.
