# Printing Service (PRINTZ)

The REST API of the printing partner in the GIFTS-4-U control tower. It stores print jobs in its own SQLite database and gives other services the status of their print jobs.

Built with Node.js 24, Express, Prisma 7, TypeScript and SQLite. Ports, paths and the JSON format follow `contracts.md`.

## Quick start

```bash
# Create your local environment file (port 3004, SQLite in ./data)
cp .env.example .env

# Install the packages; this also generates the Prisma client
npm install

# Create the database with the print_jobs table
npm run prisma:migrate

# Add 3 demo print jobs
npm run prisma:seed

# Start the API with hot reload
npm run dev
```

The API runs on `http://localhost:3004`. Try `http://localhost:3004/api/print-jobs` in the browser.

## API

All paths start with `/api`. Answers use the `meta` / `data` format from `contracts.md`.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/print-jobs` | All print jobs |
| GET | `/api/print-jobs?order_number=ORD-2026-000102` | Print jobs of one order (PR-08) |
| GET | `/health` | Health check |

**Example answer of `GET /api/print-jobs?order_number=ORD-2026-000102`:**

```json
{
  "meta": {
    "message_id": "fcc7fde5-7504-4978-be28-bc6a1cbe3b5c",
    "message_type": "print_job_list",
    "source": "printing",
    "sent_at": "2026-11-26T08:08:27.518Z",
    "version": 1
  },
  "data": {
    "print_jobs": [
      { "print_job_id": 2, "order_number": "ORD-2026-000102", "line_number": 1, "status": "ready_to_print", "updated_at": "2026-11-26T08:07:45.072Z" },
      { "print_job_id": 3, "order_number": "ORD-2026-000102", "line_number": 2, "status": "started", "updated_at": "2026-11-26T08:07:45.072Z" }
    ]
  }
}
```

### Errors

Errors use `meta` + `error` instead of `data`:

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | `order_number` does not look like `ORD-2026-000123`; `details` lists the field |
| 500 | `INTERNAL_ERROR` | Anything unexpected |

## Outbox: messages to the control tower

Printing tells the control tower about every step with 4 events: `print_started`, `printed`, `print_breakdown` and `print_repaired` (`contracts.md`, section 6). They go through an **outbox**, the same pattern as the web shop, so no event is lost when the control tower is down:

1. The event is **saved** in the table `outbox_messages`, with its `meta.message_id`, **in the same database transaction** as the status change it is about. So both are saved, or neither: there is never a changed job without its event (review #289).
2. After the commit, printing **sends it right away**. When it works, `sent_at` is filled in.
3. When it fails, the event stays unsent with the reason in `last_error`. The page shows: *"The control tower is not reachable now; it will be told automatically."*
4. Every **10 seconds** (and once when printing starts) all unsent events are **sent again**, oldest first, with the same `message_id`. A `409` answer counts as delivered.
5. Before sending, a message is **claimed** for a short time (`claimed_until`), so the timer and a button click never send the same message twice. A new message is claimed when it is saved, so the timer does not take it before the button has tried.

The code is in `src/services/OutboxService.ts` (save, send, retry) and `src/services/controlTowerEvents.ts` (the 4 events). `tests/outboxTransaction.integration.test.ts` proves the "both or neither" rule with a real SQLite database. The DHL booking does not use the outbox: printing needs DHL's answer (the `shipment_id`) right away, and the page has a "Retry DHL booking" button for that.

**Try it:** stop the control tower container, start a print job, and watch `docker compose logs -f printing`: every 10 seconds it says "will retry". Start the control tower again, and the lines stop because the event was delivered.

## Database

One table, `print_jobs`, as in the printing ERD (`products/ERD/entity-relationship-diagram-printing.md`):

- one print job per order line: `UNIQUE (order_number, line_number)`
- the delivery address is stored on the print job, because the DHL booking needs it
- `shipment_id` stores the id from the DHL booking; it is `NULL` until the booking succeeded
- `status` is one of `waiting_for_blanks`, `ready_to_print`, `started`, `printed`, `machine_breakdown`

The Prisma client is generated into `src/generated/prisma` and is not committed. Run `npm run prisma:generate` after changing `prisma/schema.prisma`.

## Project structure

```text
src/
├── server.ts                # Starts the API: middleware, routes, error handler
├── lib/
│   ├── prisma.ts            # Shared Prisma client (SQLite)
│   └── messages.ts          # Builds the "meta" section of every message
├── middleware/
│   ├── errorHandling.ts     # Turns errors into the contract error format
│   └── requestLogger.ts     # Logs every request
├── routes/
│   └── printJobs.ts         # GET /api/print-jobs
├── services/
│   ├── PrintJobService.ts   # Reads print jobs from the database
│   └── index.ts
└── types/
    └── index.ts             # Print job statuses and the API shape of a print job

prisma/
├── schema.prisma            # The print_jobs table
├── seed.ts                  # 3 demo print jobs
└── migrations/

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
npm run prisma:seed      # Replace all print jobs with the 3 demo jobs
npm run prisma:generate  # Regenerate the Prisma client
npm run prisma:studio    # Look at the database in the browser
```

## Unit tests

`npm test` runs the Vitest tests in `tests/`:

- `orderNumber.test.ts` – business rule: an order number looks like `ORD-2026-000123`
- `printJobs.test.ts` – `GET /api/print-jobs`: the `meta` / `data` format, the `order_number` filter and the `400 VALIDATION_ERROR`

The endpoint tests replace the database with a fake service, so they always give the same result. In VS Code, the Vitest extension shows the tests in the Testing panel.

## Environment variables

Copy `.env.example` to `.env`. `.env` is not committed.

```env
DATABASE_URL="file:./data/database.sqlite"
PORT=3004
NODE_ENV=development
```

## Docker

```bash
docker build -t printing-service .
docker run -p 3004:3004 \
  -e DATABASE_URL=file:/data/database.sqlite \
  -e PORT=3004 \
  -e SEED_DATABASE=true \
  -v $(pwd)/data:/data \
  printing-service
```

`entrypoint.sh` runs the migrations on start. With `SEED_DATABASE=true` it also runs the seed, which **replaces all print jobs** with the demo jobs.
