# Web Shop Service

The REST API of the GIFTS-4-U web shop. It stores users and orders in its own SQLite database. The web shop creates the `order_number` that every other service uses.

Built with Node.js 24, Express, Prisma 7, TypeScript and SQLite. Login uses bcrypt and JWT (bcryptjs, jsonwebtoken). Ports, paths and the JSON format follow `contracts.md`.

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
# Demo logins (password gifts4u-demo): fiona@example.com (B2C), orders@zeelandevents.example (B2B)

# Start the API with hot reload
npm run dev
```

The API runs on `http://localhost:3001`. Try `http://localhost:3001/api/orders` in the browser.

## API

All paths start with `/api`. Answers use the `meta` / `data` format from `contracts.md`.

| Method | Path | Login | Description |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | – | Create a personal (B2C) or business (B2B) account and log in (US-WS-01) |
| POST | `/api/auth/login` | – | Log in with email address and password (US-WS-02) |
| POST | `/api/auth/logout` | token | Log out; the token stops working (US-WS-02) |
| GET | `/api/auth/me` | token | The logged-in customer |
| GET | `/api/orders` | token | My orders, newest first, each with its status from the control tower (US-WS-10) |
| GET | `/api/orders?order_number=ORD-2026-000101` | token | One of my orders, as a list |
| GET | `/api/orders/ORD-2026-000101` | token | One of my orders with its lines, dates, address and status (US-WS-10) |
| POST | `/api/uploads` | token | Upload a photo for an order line (US-WS-05) |
| GET | `/api/uploads/{file_name}` | – | The photo itself; printing downloads it from here (contracts.md 5.6) |
| GET | `/api/orders/delivery-dates` | – | Promised delivery date for an order placed today (US-WS-07) |
| POST | `/api/orders/review` | token | Check an order and the stock before confirming (US-WS-07, US-WS-08) |
| POST | `/api/orders` | token | Place an order (US-WS-04), see *Placing an order* below |
| GET | `/health` | – | Health check |

*token* means the request needs the header `Authorization: Bearer <token>` with the JWT from register or login; without a valid one the answer is `401`. See *Accounts and login* below.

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

## Accounts and login

Login is only needed in the web shop (SYS-02). It is built into this service; there is no separate auth service.

**Register** (`POST /api/auth/register`, US-WS-01):

```json
{
  "first_name": "Jan", "last_name": "Bakker",
  "email": "orders@zeelandevents.example", "password": "supersecret1",
  "account_type": "business", "company_name": "Zeeland Events",
  "street": "Edisonweg", "house_number": "4", "postal_code": "4382 NW", "city": "Vlissingen", "country": "NL"
}
```

- `account_type` is `personal` (orders are B2C) or `business` (orders are B2B).
- A business account needs a `company_name`; a personal account never stores one.
- Each email address can be registered once. Capitals and spaces do not count: `Fiona@Example.com ` is the same as `fiona@example.com`.
- The password needs at least 8 characters. Only a bcrypt hash (cost 10) is stored (`src/lib/password.ts`).
- The address fields (`street`, `house_number`, `postal_code`, `city`, `country`) are optional. Empty fields are stored as `null`; `country` must be a 2-letter code. The frontend uses the saved address to fill in the order form; every order still stores its own delivery address.
- Registering logs the customer in straight away.

**Log in** (`POST /api/auth/login`, US-WS-02) with `{ "email": "...", "password": "..." }`. A wrong email address and a wrong password give the same answer, `401 INVALID_CREDENTIALS` "Email or password is incorrect.", so the answer never says which one was wrong. An unknown email address is still compared against a bcrypt hash, so the answer time does not give it away either.

Register and login both answer with:

```json
{
  "meta": { "message_type": "logged_in", "…": "…" },
  "data": {
    "token": "kQhiXAkMCSdNz4GHpic5hfbFukD4Sk7EOZTDiwR6zwI",
    "expires_at": "2026-12-10T10:00:00.000Z",
    "customer": {
      "email": "orders@zeelandevents.example", "first_name": "Jan", "last_name": "Bakker",
      "account_type": "business", "company_name": "Zeeland Events", "customer_type": "B2B",
      "address": { "street": "Edisonweg", "house_number": "4", "postal_code": "4382 NW", "city": "Vlissingen", "country": "NL" }
    }
  }
}
```

The `token` is a JWT signed with `JWT_SECRET` (HS256) that expires after `JWT_EXPIRES_IN` (default `7d`). Its claims are `sub` (user id), `account_type` and `jti` (session id). The frontend sends it as `Authorization: Bearer <token>`; the API gateway passes this header on unchanged.

Every login also gets a row in the `sessions` table, with the `jti` as its id. A protected route checks both: the JWT must be valid **and** its session must still exist. **Log out** (`POST /api/auth/logout`) deletes the session, so the token stops working at once instead of after 7 days. Expired sessions of a customer are removed when they log in again.

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | A field is missing or wrong, or a business account has no company name; `details` lists the fields |
| 401 | `INVALID_CREDENTIALS` | Login failed (one general message) |
| 401 | `TOKEN_EXPIRED` | The JWT is older than 7 days: "Your session has ended. Please log in again." |
| 401 | `TOKEN_MISSING_OR_INVALID` | No token, a token that is not ours, or a logged-out token: "Please log in to continue." |
| 409 | `DUPLICATE` | The email address is already registered |

The frontend sends the customer to `/login?reason=expired` or `/login?reason=login` on these two codes, and back to the page they came from after logging in.

## Placing an order

The order page uses three endpoints. All three follow the demo flow in contracts.md, section 4.

| Method | Path | Login | What it does |
| --- | --- | --- | --- |
| GET | `/api/orders/delivery-dates` | – | The promised delivery date for an order placed today; the earliest date the customer may choose (US-WS-07) |
| POST | `/api/orders/review` | token | Checks the order and the stock, reserves nothing, and returns the summary with both dates (US-WS-07, US-WS-08) |
| POST | `/api/orders` | token | Places the order (US-WS-04, US-WS-09) |

Request body for review and place (plain JSON, from the order page):

```json
{
  "lines": [
    { "sku": "SKU02LW", "quantity": 2 },
    { "sku": "SKU03MP", "quantity": 1 }
  ],
  "delivery_address": {
    "recipient_name": "Fiona de Vries", "street": "Edisonweg", "house_number": "4",
    "postal_code": "4382 NW", "city": "Vlissingen", "country": "NL"
  },
  "phone": "+31 6 12345678",
  "required_delivery_date": ""
}
```

- An order needs at least one line (at most 50) and a delivery address. Every quantity is at least 1. The same product may be on more than one line; the stock is checked per product.
- A personal account (B2C) orders at most 1000 per line. A business account (B2B) has no limit, as long as the warehouse has the stock (US-WS-06).
- `required_delivery_date` is optional; empty means the promised date (order date + 5 working days). It may not be earlier than the promised date.
- The order belongs to the logged-in customer. Its `customer_type` comes from the account, and `order_created` carries the `company_name` of a business account (`null` for B2C).
- `phone` is required: 8 to 15 digits, with an optional `+`, spaces, dashes or brackets. It is stored on the order, and `order_created` carries it in `contact`, together with the name and email address of the account that placed the order.

**Review** (`POST /api/orders/review`) checks the products and dates, and asks the warehouse how much is available (`GET /stock/availability`, one call per product). Nothing is reserved. When there is not enough, the order is rejected before it is confirmed: `409 INSUFFICIENT_STOCK` with `{ sku, requested, available }` per product, and `rejected_demand` goes to the control tower. Otherwise the answer is the summary: every line with name, size, colour, price and line total, the total, the address, the phone number and both delivery dates.

**Place** (`POST /api/orders`):

1. The products and prices are read from the warehouse (`GET /products`). Prices are copied into the order.
2. The order gets the next order number from `order_number_counters` (e.g. `ORD-2026-000104`). This is one SQL statement, so two orders placed at the same moment never get the same number. A number of a rejected order is not used again, so there can be gaps.
3. All lines are reserved together at the warehouse (`POST /reservations`). The warehouse does this in one transaction, so two customers can never both get the last unit (US-WS-09). If the warehouse answers `409 INSUFFICIENT_STOCK`, the answer is `409` with the message **"No longer available"** and the shortfall per product, `rejected_demand` goes to the control tower, and **no order is stored**. If the warehouse cannot be reached, nothing is stored and the answer is `502`.
4. The order with all its lines and the outgoing messages are stored in one transaction: one print job per order line for printing (`create_print_job`, `POST /print-jobs`) and one `order_created` for the control tower (`POST /events`). Every line goes to printing, also without a photo or text. If storing fails, every reservation is released again (`DELETE /reservations/{reservation_ref}`).
5. The messages are sent right away. Answer `201` with `data.order` and `data.messages[]`, which says per message whether it was delivered.

## Personalisation: photo and text (US-WS-05, US-WS-14)

Every order line can get a photo, a text, or both. Both are optional.

1. The order page uploads the photo as soon as the customer chooses it: `POST /api/uploads` with the file itself as the body (`Content-Type: image/jpeg` or `image/png`). The answer has `data.file_name`, a new random name like `3f2b8c1e-….jpg`.
2. The order lines send that name as `photo_file`, and the text as `text` (at most 200 characters; a blank text counts as no text). Until the order is confirmed, the customer can replace or remove both.
3. When the order is placed, `order_items.photo_path` and `personalisation_text` are stored, and the print job of that line gets `photo_url` (e.g. `http://webshop:3001/api/uploads/3f2b8c1e-….jpg`) and `text`. Lines without a photo or text still go to printing, with `photo_url` and `text` set to `null` (contracts.md 1.2).

Rules (`src/lib/photos.ts`):

- A photo is a JPEG or PNG of at most 10 MB. The type is read from the first bytes of the file, not from its name or `Content-Type`, so a renamed file is refused.
- Photos are saved in `UPLOADS_DIR` (in Docker `/data/uploads`, on the `webshop-data` volume). Every upload is stored in `photo_uploads` with the customer who uploaded it, and an order can only use the customer's own photos.
- `GET /api/uploads/{file_name}` only accepts names the web shop handed out itself, so a name can never point outside the uploads folder. It needs no login: printing calls it, and the names are random.

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Not a JPEG or PNG, an empty upload, or an order line with a photo of someone else |
| 401 | `TOKEN_EXPIRED` / `TOKEN_MISSING_OR_INVALID` | Uploading without a login |
| 404 | `NOT_FOUND` | `GET /api/uploads/{file_name}` for an unknown photo |
| 413 | `PHOTO_TOO_LARGE` | A photo above 10 MB |

## My orders (US-WS-10)

`GET /api/orders` and `GET /api/orders/{order_number}` only return the orders of the logged-in customer. Another customer's order answers `404`, the same as an unknown one.

The status comes from the control tower (`GET /orders/{order_number}`, contracts.md 5.5), asked for every order when the customer opens the page, and again every 30 seconds while the page is open. Each order gets a `tracking` object:

```json
{ "available": true, "status": "in_transit", "open_exceptions": ["failed_delivery"], "promised_delivery_date": "2026-12-08", "last_update_at": "2026-12-07T09:12:00.000Z" }
```

- `available` is `false` when the control tower could not be reached. The orders are still shown, with "Status not available right now".
- `status` is `null` when the control tower does not know the order yet.
- The page shows the control tower's `promised_delivery_date` when it has one, because the control tower can change it (US-CT-23). A failed delivery moves it to the next delivery attempt; the page then shows the new date with "Changed, was …", within a minute and without reloading.

### Outbox and automatic retry

US-WS-15: an order is never lost when printing or the control tower is down.

- **Saved before sending.** Every outgoing message is stored in `outbox_messages` with its full JSON envelope, in the same transaction as the order, before anything is sent.
- **Retried until received.** A message that cannot be delivered (partner down, endpoint not built yet) stays there with `sent_at = null` and the reason in `last_error`. The web shop sends all such messages again when it starts and then every 10 seconds, with the same `meta.message_id`, so the receiver can recognise a repeat (contracts.md, section 2). A `409` answer counts as delivered.
- **Never sent twice.** Before sending, a sender claims the message in one SQL statement: only when it is still unsent and nobody else holds it (`claimed_until`). So the retry timer, a new order and a second web shop process can never send the same message at the same moment, and a message with `sent_at` set is never sent again. If a web shop stops halfway through a send, its claim runs out after 30 seconds and the message is retried; should that message have arrived after all, the receiver ignores the repeated `message_id`.

| Status | Code | When |
| --- | --- | --- |
| 201 | – | Order stored; see `data.messages` for printing and the control tower |
| 401 | `TOKEN_EXPIRED` / `TOKEN_MISSING_OR_INVALID` | Not logged in, or the login has ended |
| 400 | `VALIDATION_ERROR` | A field is missing or wrong, a product does not exist, a B2C line is above 1000, or the required date is before the promised date; `details` names the field, e.g. `lines.1.quantity` |
| 409 | `INSUFFICIENT_STOCK` | Not enough stock; `details` lists `sku`, `requested` and `available`. From `POST /api/orders` the message is "No longer available" |
| 502 | `WAREHOUSE_UNAVAILABLE` | The warehouse could not be reached or answered with an error |

## Business rules

These rules live in `src/lib/` and have unit tests:

- **Order number** (`orderNumber.ts`): `ORD-` + 4-digit year + `-` + 6-digit sequence, e.g. `ORD-2026-000123`. `formatOrderNumber(2026, 123)` builds one.
- **Next order number** (`orderNumber.ts`): `nextOrderNumber('ORD-2026-000103', 2026)` gives `ORD-2026-000104`; the first order of a year gets `000001`.
- **Accounts** (`accounts.ts`): personal = B2C, business = B2B; a business account needs a company name; email addresses are compared in lower case.
- **Passwords** (`password.ts`): bcrypt hash with cost 10.
- **Login token** (`token.ts`): signs the JWT and checks it; tells an expired token apart from a missing or invalid one.
- **Delivery date** (`deliveryDate.ts`): the promised delivery date is the order date + 5 working days (Monday to Friday; public holidays are not excluded). The customer's required delivery date may not be earlier.

## Database

The tables from the web shop ERD (`products/ERD/entity-relationship-diagram-webshop.md`):

- `users`: customers; `company_name` is only filled for business accounts; `email` is unique; the optional address (`street`, `house_number`, `postal_code`, `city`, `country`) fills in the order form
- `sessions`: one row per login; the id is the `jti` of the JWT. Logging out deletes the row.
- `order_number_counters`: the last order number handed out per year, so simultaneous orders never share a number
- `orders`: one row per order with the delivery address and the two delivery dates; `order_number` is unique
- `order_items`: one row per order line, `UNIQUE (order_id, line_number)`; personalisation (`photo_path`, `personalisation_text`) is optional
- `photo_uploads`: every uploaded photo with the customer who uploaded it; the file itself is in `UPLOADS_DIR`
- `returns`: return requests per order line
- `outbox_messages`: messages to the control tower and printing, stored with the full JSON envelope so a retry keeps the same `message_id`; `claimed_until` marks a message that a sender is sending right now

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
│   ├── partners.ts          # Partner URLs and the demo customer
│   ├── errors.ts            # AppError: expected errors with their own status and code
│   ├── accounts.ts          # Business rules: account type, company name, email
│   ├── password.ts          # Business rule: password hashing (bcrypt)
│   ├── token.ts             # Business rule: the login JWT
│   ├── orderNumber.ts       # Business rule: order number format
│   ├── photos.ts            # Business rules: photo type and size, text length, photo_url
│   └── deliveryDate.ts      # Business rule: promised delivery date
├── middleware/
│   ├── auth.ts              # requireLogin: only logged-in customers get through
│   ├── errorHandling.ts     # Turns errors into the contract error format
│   └── requestLogger.ts     # Logs every request
├── routes/
│   ├── auth.ts              # register, login, logout, me
│   ├── orders.ts            # my orders, delivery dates, review, place an order
│   └── uploads.ts           # upload a photo, get a photo
├── services/
│   ├── AuthService.ts       # Registers, logs in and out, finds the customer behind a token
│   ├── OrderService.ts      # My orders with their status, reviews and places an order
│   ├── PhotoService.ts      # Saves and reads customer photos
│   ├── OutboxService.ts     # Claims and sends stored messages, retries them every 10 seconds
│   ├── partnerClients.ts    # Calls to the warehouse, sending stored messages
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
- `orderRules.test.ts`: line numbers, the B2C quantity limit, and the stock check per product
- `deliveryDate.test.ts`: promised delivery date (weekends, end of year) and the required-date rule
- `accounts.test.ts`, `password.test.ts`, `token.test.ts`: the account rules, password hashing and the JWT (expired, forged, unsigned)
- `AuthService.test.ts`: registering (company name, duplicate email), logging in with one general error, sessions and logging out
- `auth.test.ts`: the `/api/auth` endpoints and their `400` / `401` / `409` answers, with real JWTs (`vitest.config.ts` sets a test `JWT_SECRET`)
- `orders.test.ts`: my orders (`GET /api/orders`, `GET /api/orders/{order_number}`, only your own, with the status), `GET /api/orders/delivery-dates`, `POST /api/orders/review` and `POST /api/orders`, covering the `meta` / `data` format, the filters, the validation of every line including photo and text, the login check (`401`) and the `409` / `502` answers
- `OrderService.test.ts`: reviewing and placing an order with several lines for a B2C or B2B customer: stock check, reservation, stored lines, one print job per line, `order_created` with `company_name`, "No longer available" and `rejected_demand`, releasing every reservation when storing fails
- `lastUnit.integration.test.ts` (US-WS-09): the real order service with a real temporary SQLite database and a stand-in warehouse; two (and ten) customers order the last unit at the same moment and only one order succeeds; simultaneous orders get different order numbers
- `partnerClients.test.ts`: the calls to the warehouse and the control tower, and sending stored messages
- `photos.test.ts`: photo type from the file bytes, safe file names, `photo_url`, cleaning the text
- `uploads.test.ts`: `POST /api/uploads` and `GET /api/uploads/{file_name}` with a real temporary folder: JPEG and PNG, refusing other files, 10 MB limit, login, unknown and unsafe names, and that customers can only use their own photos
- `OutboxService.test.ts`: claiming a message before sending, marking messages as sent, keeping failed ones, and the automatic retry
- `outbox.integration.test.ts` (US-WS-15): the real outbox and order service with a real temporary SQLite database and stand-in partners on real ports; an order placed while printing and the control tower are down keeps its messages, which arrive once each when the partners are back; the retry timer, a new order and two web shop processes sending at the same moment never send a message twice; a claim left by a stopped web shop runs out

The endpoint tests replace the database with a fake service, so they always give the same result. In VS Code, the Vitest extension shows the tests in the Testing panel.

## Environment variables

Copy `.env.example` to `.env`. `.env` is not committed.

```env
DATABASE_URL="file:./data/database.sqlite"
PORT=3001
NODE_ENV=development

# Partner services, including /api. In Docker Compose these are http://warehouse:3002/api etc.
WAREHOUSE_URL=http://localhost:3002/api
PRINTING_URL=http://localhost:3004/api
CONTROLTOWER_URL=http://localhost:3006/api

# Customer photos (US-WS-05): where they are saved, and the address printing downloads them from.
# In Docker Compose: UPLOADS_DIR=/data/uploads and PHOTO_BASE_URL=http://webshop:3001/api/uploads
UPLOADS_DIR=./uploads
PHOTO_BASE_URL=http://localhost:3001/api/uploads

# Login (US-WS-02): the secret that signs the JWT, and how long a login lasts. The service does not start without JWT_SECRET.
JWT_SECRET=dev-secret-change-in-production
JWT_EXPIRES_IN=7d
```

## Docker

```bash
docker build -t webshop-service .
docker run -p 3001:3001 \
  -e DATABASE_URL=file:/data/database.sqlite \
  -e PORT=3001 \
  -e JWT_SECRET=dev-secret-change-in-production \
  -e UPLOADS_DIR=/data/uploads \
  -e SEED_DATABASE=true \
  -v $(pwd)/data:/data \
  webshop-service
```

`entrypoint.sh` runs the migrations on start. With `SEED_DATABASE=true` it also runs the seed, which **replaces all users and orders** with the demo data.
