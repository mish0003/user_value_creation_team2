# Printing Service (PRINTZ)

The REST API of the printing partner in the GIFTS-4-U control tower. It receives print jobs from the web shop, keeps them in its own SQLite database, books the DHL shipment when an order is printed, and tells the control tower about every step.

Built with Node.js 24, Express, Prisma 7, TypeScript and SQLite. Ports, paths and the JSON format follow `contracts.md`. The page for the operator is in `frontend/printing`.

## Quick start

```bash
# Create your local environment file (port 3004, SQLite in ./data)
cp .env.example .env

# Install the packages; this also generates the Prisma client
npm install

# Create the database with the print_jobs, print_job_statuses and outbox_messages tables
npm run prisma:migrate

# Add 3 demo print jobs
npm run prisma:seed

# Start the API with hot reload
npm run dev
```

The API runs on `http://localhost:3004`. Try `http://localhost:3004/api/print-jobs` in the browser. Through the API gateway the same paths start with `http://localhost:3000/printing/...`.

## API

All paths start with `/api/print-jobs`. Answers use the `meta` / `data` format from `contracts.md`. A POST body is `{ "data": { ... } }`.

| Method | Path | Called by | What it does | Story |
| --- | --- | --- | --- | --- |
| GET | `/api/print-jobs` | printing page, other services | All print jobs, the oldest first | PR-08, US-PR-03 |
| GET | `/api/print-jobs?order_number=ORD-2026-000102` | other services | The print jobs of one order | PR-08 |
| POST | `/api/print-jobs` | web shop | A new print job for one order line (`create_print_job`) | PR-01 |
| POST | `/api/print-jobs/blanks-ready` | DHL service (blanks delivered) | All jobs of the order go from `waiting_for_blanks` to `ready_to_print` | WH-09 |
| POST | `/api/print-jobs/{id}/start` | printing page | "Start printing": `ready_to_print` → `started`, and tells the control tower | US-PR-05 |
| POST | `/api/print-jobs/{id}/printed` | printing page | "Printed / ready to ship": `started` → `printed`; when the whole order is printed it books DHL once (through the outbox) and then tells the control tower | T18, US-PR-06, US-PR-09 |
| POST | `/api/print-jobs/breakdown` | printing page | "Report machine breakdown" for the chosen jobs, with the expected repair time | US-PR-07 |
| POST | `/api/print-jobs/repaired` | printing page | "Machine repaired": the chosen jobs go back to their old status | US-PR-08 |
| GET | `/api/print-jobs/{id}` | printing page | One print job with product, size, quantity, text and `has_photo` | US-PR-04 |
| GET | `/api/print-jobs/{id}/photo` | printing page | The customer photo itself (an image, not JSON), fetched from the web shop | US-PR-04 |

`GET /health` answers `{ "status": "ok", "service": "printing-service", ... }` when the service runs.

**One print job in the list** (`GET /api/print-jobs`):

```json
{
  "print_job_id": 73,
  "print_number": "PRN-000073",
  "order_number": "ORD-2026-000107",
  "line_number": 1,
  "sku": "SKU02LW",
  "status": "ready_to_print",
  "status_label": "Ready to print",
  "shipment_id": null,
  "expected_repair_at": null,
  "photo_file_name": "cb97955e-c81d-4e68-a748-1cff269f74ae.jpg",
  "has_photo": true,
  "updated_at": "2026-12-11T17:46:00.000Z"
}
```

- `print_number` is printing's own number (`PRN-` + id). `order_number` stays the shared order ID of all services.
- `status_label` is the readable name from the status table, for the page.

**Body examples:**

```json
// POST /api/print-jobs/blanks-ready
{ "data": { "order_number": "ORD-2026-000102" } }

// POST /api/print-jobs/breakdown
{ "data": { "print_job_ids": [4, 5], "expected_repair_at": "2026-12-11T15:30:00Z" } }

// POST /api/print-jobs/repaired
{ "data": { "print_job_ids": [4, 5] } }
```

The page buttons (start, printed, breakdown, repaired) answer with `control_tower_notified` and a `warning`. When the change is saved but the control tower could not be reached, `control_tower_notified` is `false` and `warning` says so; the change is **not** undone.

"Printed / ready to ship" also answers with `dhl_booked`. When the last job of the order is printed but DHL could not be reached, `dhl_booked` is `false`, the job stays `printed`, and `warning` says: *"Printed. DHL is not reachable now; the shipment will be booked automatically."* The page then shows *"Waiting for DHL booking"* until the outbox has booked it (S3-19).

### Messages printing sends

| To | Path | Message | When |
| --- | --- | --- | --- |
| DHL | `POST /bookings` | `create_booking` | The last job of an order is printed (one package per order) |
| Control tower | `POST /events` | `print_started` | "Start printing" |
| Control tower | `POST /events` | `printed` | Only after DHL has booked the whole order (BR4), once per order, with all its print job ids |
| Control tower | `POST /events` | `print_breakdown` | "Report machine breakdown" |
| Control tower | `POST /events` | `print_repaired` | "Machine repaired" |

The addresses come from `DHL_URL` and `CONTROLTOWER_URL` (see below), never from the code.

### Errors

Errors use `meta` + `error` instead of `data`:

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | A field is missing or wrong, e.g. `order_number` does not look like `ORD-2026-000123`, or the repair time is in the past; `details` lists the field |
| 404 | `NOT_FOUND` | The print job or order does not exist |
| 404 | `NO_PHOTO` | The photo was asked for a job without a photo |
| 409 | `DUPLICATE` | The web shop sends the same order line twice; the web shop treats this as "already delivered" |
| 409 | `INVALID_STATUS` | The button does not fit the status, e.g. "Start" on a job that is not `ready_to_print` |
| 502 | `PHOTO_NOT_AVAILABLE` | The web shop did not give the photo |
| 500 | `INTERNAL_ERROR` | Anything unexpected |

## Outbox: messages to the control tower and DHL

Printing tells the control tower about every step with 4 events: `print_started`, `printed`, `print_breakdown` and `print_repaired` (`contracts.md`, section 6). They go through an **outbox**, the same pattern as the web shop, so no event is lost when the control tower is down:

1. The event is **saved** in the table `outbox_messages`, with its `meta.message_id`, **in the same database transaction** as the status change it is about. So both are saved, or neither: there is never a changed job without its event (review #289).
2. After the commit, printing **sends it right away**. When it works, `sent_at` is filled in.
3. When it fails, the event stays unsent with the reason in `last_error`. The page shows: *"The control tower is not reachable now; it will be told automatically."*
4. Every **10 seconds** (and once when printing starts) all unsent events are **sent again**, oldest first, with the same `message_id`. A `409` answer counts as delivered.
5. Before sending, a message is **claimed** for a short time (`claimed_until`), so the timer and a button click never send the same message twice. A new message is claimed when it is saved, so the timer does not take it before the button has tried.

The code is in `src/services/OutboxService.ts` (save, send, retry) and `src/services/controlTowerEvents.ts` (the 4 events). `tests/outboxTransaction.integration.test.ts` proves the "both or neither" rule with a real SQLite database.

### The DHL booking (S3-19)

Since S3-19 the DHL booking goes through the same outbox (target `dhl`), so the operator never has to click "Retry":

1. When the **last** job of an order is printed, the `create_booking` message is saved in the outbox **in the same transaction** as the status `printed`. Both are saved, or neither.
2. After the commit, printing sends it right away. When DHL is down, the job stays `printed` without a `shipment_id`, and the timer tries again every 10 seconds.
3. **Before every send, printing asks DHL** (`GET /shipments?order_number=...&leg=print_to_customer`) if the order already has a shipment. DHL has no duplicate check, so when DHL booked it last time but its answer was lost (for example a timeout), printing uses that shipment instead of booking twice. When DHL cannot be asked, nothing is sent and the timer tries again.
4. When the booking exists, in one transaction: the booking is marked as sent, every printed job of the order gets the `shipment_id`, and the `printed` event for the control tower is saved. Then the event is sent. So the control tower hears "printed" only after the booking (BR4), and only once.

**Try it:** stop the control tower container, start a print job, and watch `docker compose logs -f printing`: every 10 seconds it says "will retry". Start the control tower again, and the lines stop because the event was delivered.

**Try the DHL booking:** stop the DHL container (`docker compose stop dhl`), click "Printed / ready to ship" on the last job of an order, and see the warning and *"Waiting for DHL booking"*. Start DHL again (`docker compose start dhl`): within 10 seconds the order gets its shipment number and the control tower shows it as printed. Note: the DHL container fills its demo data again when it starts, so do this as a short test, not in the middle of a demo.

## Database

Three tables, as in the printing ERD (`products/ERD/entity-relationship-diagram-printing.md`):

**`print_jobs`** – one row per order line:

- `UNIQUE (order_number, line_number)`
- `print_number` is unique, e.g. `PRN-000073`
- the delivery address is stored on the print job, because the DHL booking needs it
- `photo_url` and `photo_file_name` say which photo was used; `NULL` when the customer sent only text
- `shipment_id` is the id from the DHL booking; `NULL` until the booking succeeded
- `expected_repair_at` and `status_before_breakdown` are only filled during a machine breakdown

**`print_job_statuses`** – the allowed statuses, with a readable label and the normal order:

| code | label |
| --- | --- |
| `waiting_for_blanks` | Waiting for blanks |
| `ready_to_print` | Ready to print |
| `started` | Started |
| `printed` | Printed / ready to ship |
| `machine_breakdown` | Machine breakdown |

`print_jobs.status` and `print_jobs.status_before_breakdown` are foreign keys to `print_job_statuses.code`, so only an allowed status can be stored. A new status needs a migration that adds its row.

**`outbox_messages`** – the messages to the control tower and DHL (see "Outbox" above):

- `target` is `controltower` or `dhl`, and `message_type` is for example `printed` or `create_booking`
- `payload` is the full JSON message, so every retry sends exactly the same message
- `attempts` and `last_error` say how often it was tried and why the last try failed
- `sent_at` is `NULL` until the message is delivered
- `claimed_until` is only filled while the message is being sent
- the table has no foreign key to `print_jobs`; the order number is inside the message

The Prisma client is generated into `src/generated/prisma` and is not committed. Run `npm run prisma:generate` after changing `prisma/schema.prisma`.

## Project structure

```text
src/
├── server.ts                # Starts the API on its port
├── app.ts                   # Middleware, routes and the error handler
├── lib/
│   ├── prisma.ts            # Shared Prisma client (SQLite)
│   ├── messages.ts          # Builds the "meta" section of every message
│   ├── errors.ts            # AppError: an expected error with a status and a code
│   ├── orderNumber.ts       # Rule: an order number looks like ORD-2026-000123
│   ├── printNumber.ts       # id 4 -> PRN-000004
│   ├── photoFileName.ts     # The photo file name from the photo URL
│   ├── weights.ts           # Weight per product type for the DHL booking
│   ├── orderLock.ts         # Work for the same order runs one after the other (one DHL booking per order)
│   └── partners.ts          # Addresses of DHL and the control tower
├── middleware/
│   ├── errorHandling.ts     # Turns errors into the contract error format
│   └── requestLogger.ts     # Logs every request
├── routes/
│   └── printJobs.ts         # All /api/print-jobs endpoints
├── services/
│   ├── PrintJobService.ts   # The business rules and the database work
│   ├── partnerClients.ts    # Messages to DHL and the control tower
│   ├── photoClient.ts       # Gets the customer photo from the web shop
│   └── index.ts
└── types/
    └── index.ts             # The API shape of a print job

prisma/
├── schema.prisma            # The print_jobs, print_job_statuses and outbox_messages tables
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
npm test                 # Unit tests with Vitest (no running API needed)
npm run test:api         # Smoke test (the API must be running)

npm run prisma:migrate   # Create or update the database
npm run prisma:seed      # Replace all print jobs with the 3 demo jobs
npm run prisma:generate  # Regenerate the Prisma client
npm run prisma:studio    # Look at the database in the browser
```

## Unit tests

`npm test` runs the Vitest tests in `tests/`. The endpoint tests replace the database with a fake service, so they always give the same result. In VS Code, the Vitest extension shows the tests in the Testing panel.

| File | What it tests |
| --- | --- |
| `printJobs.test.ts` | `GET /api/print-jobs`: format, filter, status label and photo fields |
| `viewPrintJob.test.ts` | `GET /api/print-jobs/{id}` and the photo endpoint |
| `receiveRoutes.test.ts`, `receivePrintJobs.test.ts` | Receiving print jobs, blanks ready and "Start printing" |
| `markPrinted.test.ts` | "Printed / ready to ship": one DHL booking per order, saved in the outbox together with `printed` |
| `outbox.test.ts` | The outbox: save, send, retry, claim; the DHL booking (DHL down, no double booking, `printed` only after the booking) |
| `outboxTransaction.integration.test.ts` | "Both or neither" with a real SQLite database, and DHL down → retry → one `printed` event |
| `breakdown.test.ts`, `breakdownRoute.test.ts` | Machine breakdown |
| `repaired.test.ts` | Machine repaired |
| `photo.test.ts`, `photoFileName.test.ts` | Getting the photo and its file name |
| `partnerClients.test.ts` | The booking data and the calls to DHL and the control tower |
| `orderLock.test.ts` | Work for the same order runs one after the other |
| `orderNumber.test.ts`, `printNumber.test.ts`, `weights.test.ts` | Small business rules |
| `statusLabels.test.ts` | The readable status labels |
| `statusTable.integration.test.ts` | The status table in a real SQLite database |

## Environment variables

Copy `.env.example` to `.env`. `.env` is not committed.

```env
DATABASE_URL="file:./data/database.sqlite"
PORT=3004
NODE_ENV=development

# Partner services that printing calls
DHL_URL=http://localhost:3005/api
CONTROLTOWER_URL=http://localhost:3006/api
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

`entrypoint.sh` runs the migrations on start. With `SEED_DATABASE=true` it also runs the seed, which **replaces all print jobs** with the demo jobs. In `docker compose` this is on, so every restart of printing starts with the demo jobs again.
