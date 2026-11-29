# Warehouse Service

The REST API of the warehouse partner in the GIFTS-4-U control tower. It stores the stock per SKU in its own SQLite database and gives the web shop the product list with the quantity that is available to promise.

Built with Node.js 24, Express, Prisma 7, TypeScript and SQLite. Ports, paths and the JSON format follow `contracts.md`.

## Quick start

```bash
# Create your local environment file (port 3002, SQLite in ./data)
cp .env.example .env

# Install the packages; this also generates the Prisma client
npm install

# Create the database with the inventory table
npm run prisma:migrate

# Add 4 demo products
npm run prisma:seed

# Start the API with hot reload
npm run dev
```

The API runs on `http://localhost:3002`. Try `http://localhost:3002/api/products` in the browser.

## API

All paths start with `/api`. Answers use the `meta` / `data` format from `contracts.md`.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/products` | Product list with the available quantity per SKU (WH-13) |
| GET | `/health` | Health check |

**Example answer of `GET /api/products`:**

```json
{
  "meta": {
    "message_id": "0b6c3f1e-5a2d-4f7e-9c41-8d2e6a1b3c55",
    "message_type": "product_list",
    "source": "warehouse",
    "sent_at": "2026-11-29T10:00:00.000Z",
    "version": 1
  },
  "data": {
    "products": [
      { "sku": "SKU02LW", "name": "Mug", "size": "L", "colour": "White", "unit_price_cents": 1295, "available_quantity": 40 }
    ]
  }
}
```

`available_quantity` is the quantity on hand minus the quantity reserved. Stock in transit or still at the Hong Kong supplier is not available.

### Errors

Errors use `meta` + `error` instead of `data`:

| Status | Code | When |
| --- | --- | --- |
| 500 | `INTERNAL_ERROR` | Anything unexpected |

## Database

One table so far, `inventory`, as in the warehouse ERD (`products/ERD/entity-relationship-diagram-warehouse.md`):

- one row per SKU: `UNIQUE (sku)`
- stock per location: `quantity_on_hand` (Middelburg), `quantity_in_transit` (dispatched by Hong Kong), `quantity_hong_kong` (ordered, still at the supplier)
- `quantity_reserved` is the part of the stock on hand that is promised to orders
- `reorder_point` and `reorder_quantity` are used by the automatic re-order (WH-06)
- prices are whole euro cents in `unit_price_cents`

The other ERD tables (reservations, stock movements, replenishment orders and lines, alerts) are added with the endpoints that use them.

The Prisma client is generated into `src/generated/prisma` and is not committed. Run `npm run prisma:generate` after changing `prisma/schema.prisma`.

## Demo stock

| SKU | Product | Size | Colour | Price | On hand | Re-order point |
| --- | --- | --- | --- | --- | --- | --- |
| SKU01SB | Stuffed animal | S | Brown | € 14,95 | 30 | 10 |
| SKU01MW | Stuffed animal | M | White | € 19,95 | 25 | 10 |
| SKU02LW | Mug | L | White | € 12,95 | 40 | 20 |
| SKU03MP | T-shirt | M | Pink | € 17,95 | 8 | 15 |

SKU02LW and SKU01MW are the SKUs ordered in the web shop seed. SKU03MP starts below its re-order point, for the low-stock demo.

## Project structure

```text
src/
├── app.ts                   # Builds the Express app: middleware, routes, error handler
├── server.ts                # Starts the app on port 3002
├── lib/
│   ├── prisma.ts            # Shared Prisma client (SQLite)
│   ├── messages.ts          # Builds the "meta" section of every message
│   └── stock.ts             # Business rule: available to promise
├── middleware/
│   ├── errorHandling.ts     # Turns errors into the contract error format
│   └── requestLogger.ts     # Logs every request
├── routes/
│   └── products.ts          # GET /api/products
├── services/
│   ├── InventoryService.ts  # Reads the stock from the database
│   └── index.ts
└── types/
    └── index.ts             # The API shape of a product

prisma/
├── schema.prisma            # The inventory table
├── seed.ts                  # 4 demo products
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
npm run prisma:seed      # Replace all products with the 4 demo products
npm run prisma:generate  # Regenerate the Prisma client
npm run prisma:studio    # Look at the database in the browser
```

## Unit tests

`npm test` runs the Vitest tests in `tests/`:

- `stock.test.ts` – business rule: available to promise = quantity on hand − quantity reserved, never below 0
- `products.test.ts` – `GET /api/products`: the `meta` / `data` format, stock in transit is not available, an empty list and the `500 INTERNAL_ERROR`

The endpoint tests replace the database with a fake service, so they always give the same result. In VS Code, the Vitest extension shows the tests in the Testing panel.

## Environment variables

Copy `.env.example` to `.env`. `.env` is not committed.

```env
DATABASE_URL="file:./data/database.sqlite"
PORT=3002
NODE_ENV=development
```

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

`entrypoint.sh` runs the migrations on start. With `SEED_DATABASE=true` it also runs the seed, which **replaces all products** with the demo products.
