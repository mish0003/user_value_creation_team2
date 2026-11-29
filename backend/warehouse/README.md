# Warehouse Service

The REST API of the warehouse partner in the GIFTS-4-U control tower. It keeps the stock per SKU in its own SQLite database, reserves stock for web shop orders (all lines or none), and sends the blanks of an order to print.

Built with Node.js 24, Express, Prisma 7, TypeScript and SQLite. Ports, paths and the JSON format follow `contracts.md`.

## Quick start

```bash
# Create your local environment file (port 3002, SQLite in ./data, URLs of printing and the control tower)
cp .env.example .env

# Install the packages; this also generates the Prisma client
npm install

# Create or update the database (inventory, reservations, stock_movements)
npm run prisma:migrate

# Add the demo stock and reservations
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
| GET | `/api/products` | Product list with the available quantity per SKU (WH-13) |
| GET | `/api/stock/availability?sku=SKU02LW&quantity=5` | Check availability; reserves nothing (WH-03) |
| POST | `/api/reservations` | Reserve stock for an order: all lines together, or none (WH-04) |
| DELETE | `/api/reservations/{reservation_ref}` | Release a reservation; `204` without a body (WH-04) |
| GET | `/api/reservations?order_number=ORD-2026-000123` | Reservation status of an order (WH-15) |

### For our own page

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/stock` | Full stock picture: on hand, reserved, available, in transit, in Hong Kong, re-order point |
| GET | `/api/reservations` | All reservations (without `order_number`) |
| POST | `/api/orders/{order_number}/sent-to-print` | The *Sent to print* button (T17, WH-09) |
| GET | `/health` | Health check |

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
2. Then printing gets `blanks_ready` (`POST /api/print-jobs/blanks-ready`, contracts.md 5.2) and the control tower gets the `sent_to_print` event (`POST /api/events`).

When printing or the control tower cannot be reached, the blanks **stay picked**, and the answer has a warning (the same as the DHL and printing buttons):

```json
"data": {
  "order_number": "ORD-2026-000101",
  "reservations": [ { "line_number": 1, "status": "picked", "…": "…" } ],
  "printing_notified": false,
  "control_tower_notified": true,
  "warning": "Blanks picked, but printing was not told (404 Not Found)"
}
```

### Errors

Errors use `meta` + `error` instead of `data`:

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Missing or wrong field, e.g. a wrong order number, quantity 0, a line number twice, an unknown SKU in an order |
| 404 | `NOT_FOUND` | Unknown SKU, reservation or order |
| 409 | `INSUFFICIENT_STOCK` | Not enough stock; `details` lists the shortage per SKU |
| 409 | `DUPLICATE` | Order already reserved, or already sent to print |
| 409 | `INVALID_STATUS` | Releasing a line that was already sent to print (same code as printing uses) |
| 500 | `INTERNAL_ERROR` | Anything unexpected |

## Database

Three tables from the warehouse ERD (`products/ERD/entity-relationship-diagram-warehouse.md`):

| Table | Holds |
| --- | --- |
| `inventory` | One row per SKU: price, stock per location (`quantity_on_hand` in Middelburg, `quantity_in_transit`, `quantity_hong_kong`), `quantity_reserved`, `reorder_point`, `reorder_quantity` |
| `reservations` | One row per reserved order line: `reservation_ref` (unique), `order_number` + `line_number` (unique together), `stock_id`, `quantity`, `status` (`reserved`, `picked`, `released`) |
| `stock_movements` | Every change to the stock on hand: `movement_type` (`RECEIPT`, `SHIPMENT`, `ADJUSTMENT`, `RETURN`), `quantity_change`, `order_number`, `operator_id` |

Available to promise = `quantity_on_hand − quantity_reserved`. It is calculated, not stored.

`ReplenishmentOrders`, `ReplenishmentOrderLines` and `WarehouseAlerts` from the ERD are added with the re-order and alert features.

The Prisma client is generated into `src/generated/prisma` and is not committed. Run `npm run prisma:generate` after changing `prisma/schema.prisma`.

## Demo data

| SKU | Product | Size | Colour | Price | On hand | Reserved | Re-order point |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SKU01SB | Stuffed animal | S | Brown | € 14,95 | 30 | 0 | 10 |
| SKU01MW | Stuffed animal | M | White | € 19,95 | 25 | 0 | 10 |
| SKU02LW | Mug | L | White | € 12,95 | 40 | 2 | 20 |
| SKU03MP | T-shirt | M | Pink | € 17,95 | 8 | 0 | 15 |

Reservations for the orders in the web shop, printing and DHL seeds:

| Order | Lines | Status | Why |
| --- | --- | --- | --- |
| ORD-2026-000101 | SKU02LW × 2 | reserved | Printing waits for the blanks: use the *Sent to print* button |
| ORD-2026-000102 | SKU02LW × 5, SKU02LW × 1 | picked | Printing already has the blanks |
| ORD-2026-000103 | SKU01MW × 1 | picked | Already delivered by DHL |

SKU03MP starts below its re-order point, for the low-stock demo.

## Project structure

```text
src/
├── app.ts                    # Builds the Express app: middleware, routes, error handler
├── server.ts                 # Starts the app on port 3002
├── lib/
│   ├── prisma.ts             # Shared Prisma client (SQLite)
│   ├── messages.ts           # Builds the "meta" section of every message
│   ├── errors.ts             # AppError: an expected error with a status and a contract error code
│   ├── partners.ts           # URLs of printing and the control tower (from environment variables)
│   ├── orderNumber.ts        # Business rule: ORD-2026-000123
│   ├── reservations.ts       # Business rule: RES-000001
│   └── stock.ts              # Business rules: available to promise, re-order point, shortages (no split orders)
├── middleware/
│   ├── errorHandling.ts      # Turns errors into the contract error format
│   └── requestLogger.ts      # Logs every request
├── routes/
│   ├── products.ts           # GET /api/products
│   ├── stock.ts              # GET /api/stock, GET /api/stock/availability
│   ├── reservations.ts       # POST, GET, DELETE /api/reservations
│   └── orders.ts             # POST /api/orders/{order_number}/sent-to-print
├── services/
│   ├── InventoryService.ts   # Reads the stock
│   ├── ReservationService.ts # Reserve, release, Sent to print (database transactions)
│   ├── partnerClients.ts     # Messages to printing and the control tower
│   └── index.ts
└── types/
    └── index.ts              # API shapes

prisma/
├── schema.prisma             # inventory, reservations, stock_movements
├── seed.ts                   # Demo stock and reservations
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

- `stock.test.ts` – business rules: available to promise, re-order point, shortages per SKU (the same SKU on two lines is added together)
- `reservationRules.test.ts` – the `RES-000001` and `ORD-2026-000123` formats
- `ReservationService.test.ts` – reserve all lines or none, duplicate order, unknown SKU, release, *Sent to print* (stock movement, both partners told, a partner that is down)
- `partnerClients.test.ts` – the messages to printing and the control tower, and their errors
- `reservations.test.ts` – every T17 endpoint: answers and `400` / `404` / `409` errors in the contract format
- `products.test.ts` – `GET /api/products`

The tests replace the database and the partners with fakes, so they always give the same result. In VS Code, the Vitest extension shows the tests in the Testing panel.

`npm run test:api` runs the whole flow against the running API: stock, availability, reserve, duplicate, insufficient stock, release, *Sent to print* and *Sent to print* twice. It uses new order numbers on every run, so it can be repeated without a new seed.

## Environment variables

Copy `.env.example` to `.env`. `.env` is not committed.

```env
DATABASE_URL="file:./data/database.sqlite"
PORT=3002
NODE_ENV=development
PRINTING_URL=http://localhost:3004/api
CONTROLTOWER_URL=http://localhost:3006/api
```

In Docker Compose, `docker-compose.yml` sets `PRINTING_URL` and `CONTROLTOWER_URL` to the service names (`http://printing:3004/api`, `http://controltower:3006/api`).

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
