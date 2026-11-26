# Web Shop Service

The REST API of the GIFTS-4-U web shop. It stores users and orders in its own SQLite database. The web shop creates the `order_number` that every other service uses.

Built with Node.js 24, Express, Prisma 7, TypeScript and SQLite. Ports, paths and the JSON format follow `contracts.md`.

## Quick start

```bash
# Create your local environment file (port 3001, SQLite in ./data)
cp .env.example .env

# Install the packages; this also generates the Prisma client
npm install

# Create the database with the web shop tables
npm run prisma:migrate

# Add 2 demo users and 3 demo orders
npm run prisma:seed

# Start the API with hot reload
npm run dev
```

The API runs on `http://localhost:3001`. Try `http://localhost:3001/api/orders` in the browser.

## API

All paths start with `/api`. Answers use the `meta` / `data` format from `contracts.md`.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/orders` | All orders with their lines, newest first |
| GET | `/api/orders?order_number=ORD-2026-000101` | One order |
| GET | `/health` | Health check |

**Example answer of `GET /api/orders?order_number=ORD-2026-000101`:**

```json
{
  "meta": {
    "message_id": "0b6c2d1e-5f8a-4c3b-9e7d-1a2b3c4d5e6f",
    "message_type": "order_list",
    "source": "webshop",
    "sent_at": "2026-11-26T22:40:00.000Z",
    "version": 1
  },
  "data": {
    "orders": [
      {
        "order_number": "ORD-2026-000101",
        "customer_type": "B2C",
        "recipient_name": "Fiona de Vries",
        "city": "Vlissingen",
        "required_delivery_date": "2026-12-02",
        "promised_delivery_date": "2026-12-02",
        "created_at": "2026-11-25T10:00:00.000Z",
        "lines": [{ "line_number": 1, "sku": "SKU02LW", "quantity": 2, "unit_price_cents": 1295 }]
      }
    ]
  }
}
```

An order has no status here: the status is owned by the control tower (WS-07).

### Errors

Errors use `meta` + `error` instead of `data`:

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | `order_number` does not look like `ORD-2026-000123`; `details` lists the field |
| 500 | `INTERNAL_ERROR` | Anything unexpected |

## Business rules

Both rules live in `src/lib/` and have unit tests:

- **Order number** (`orderNumber.ts`): `ORD-` + 4-digit year + `-` + 6-digit sequence, e.g. `ORD-2026-000123`. `formatOrderNumber(2026, 123)` builds one.
- **Delivery date** (`deliveryDate.ts`): the promised delivery date is the order date + 5 working days (Monday to Friday; public holidays are not excluded). The customer's required delivery date may not be earlier.

## Database

The tables from the web shop ERD (`products/ERD/entity-relationship-diagram-webshop.md`):

- `users`: customers; `company_name` is only filled for business accounts
- `orders`: one row per order with the delivery address and the two delivery dates; `order_number` is unique
- `order_items`: one row per order line, `UNIQUE (order_id, line_number)`; personalisation (photo, text) is optional
- `returns`: return requests per order line
- `outbox_messages`: messages to the control tower and printing, stored with the full JSON envelope so a retry keeps the same `message_id`

The demo orders `ORD-2026-000101` to `ORD-2026-000103` match the print jobs and shipments in the printing and DHL seeds.

The Prisma client is generated into `src/generated/prisma` and is not committed. Run `npm run prisma:generate` after changing `prisma/schema.prisma`.

## Project structure

```text
src/
├── app.ts                   # Builds the Express app: middleware, routes, error handler
├── server.ts                # Starts the app on port 3001
├── lib/
│   ├── prisma.ts            # Shared Prisma client (SQLite)
│   ├── messages.ts          # Builds the "meta" section of every message
│   ├── orderNumber.ts       # Business rule: order number format
│   └── deliveryDate.ts      # Business rule: promised delivery date
├── middleware/
│   ├── errorHandling.ts     # Turns errors into the contract error format
│   └── requestLogger.ts     # Logs every request
├── routes/
│   └── orders.ts            # GET /api/orders
├── services/
│   ├── OrderService.ts      # Reads orders from the database
│   └── index.ts
└── types/
    └── index.ts             # The API shape of an order

prisma/
├── schema.prisma            # The web shop tables
├── seed.ts                  # 2 demo users, 3 demo orders
└── migrations/

tests/                       # Vitest unit tests
data/                        # Local SQLite database (not committed)
test-api.js                  # Smoke test against a running API (npm run test:api)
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
npm run prisma:seed      # Replace all users and orders with the demo data
npm run prisma:generate  # Regenerate the Prisma client
npm run prisma:studio    # Look at the database in the browser
```

## Unit tests

`npm test` runs the Vitest tests in `tests/`:

- `orderNumber.test.ts`: checking and building order numbers
- `deliveryDate.test.ts`: promised delivery date (weekends, end of year) and the required-date rule
- `orders.test.ts`: `GET /api/orders`, covering the `meta` / `data` format, the `order_number` filter and the `400 VALIDATION_ERROR`

The endpoint tests replace the database with a fake service, so they always give the same result. In VS Code, the Vitest extension shows the tests in the Testing panel.

## Environment variables

Copy `.env.example` to `.env`. `.env` is not committed.

```env
DATABASE_URL="file:./data/database.sqlite"
PORT=3001
NODE_ENV=development
```

## Docker

```bash
docker build -t webshop-service .
docker run -p 3001:3001 \
  -e DATABASE_URL=file:/data/database.sqlite \
  -e PORT=3001 \
  -e SEED_DATABASE=true \
  -v $(pwd)/data:/data \
  webshop-service
```

`entrypoint.sh` runs the migrations on start. With `SEED_DATABASE=true` it also runs the seed, which **replaces all users and orders** with the demo data.
