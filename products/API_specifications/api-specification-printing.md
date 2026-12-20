# API Specification: Printing Service

Version 1 of the API. This document describes every endpoint of the printing service (PRINTZ), the data objects in its messages and the messages it sends to other services. The general rules for all services are in `contracts.md`.

## 1. About

The printing API gives access to the print jobs of PRINTZ. With it you can send a new print job, report that the blanks arrived, follow the status of a print job, and do everything the print operator does: start a job, mark it as printed, and report a machine breakdown or a repair.

| Who uses it | What for |
| --- | --- |
| Web Shop | Sending one print job per order line |
| DHL | Reporting that the blanks of an order were delivered at the print shop |
| Printing page | Everything the print operator does |
| Control Tower page | Print job status and customer photo of an order, through the API gateway |

## 2. Access

| | |
| --- | --- |
| **Base URL in Docker** | `http://printing:3004/api` |
| **Base URL on your own laptop** | `http://localhost:3004/api` |
| **Through the API gateway (frontends)** | `http://localhost:3000/printing/api` |
| **Format** | JSON, `Content-Type: application/json`, field names in `snake_case`. Only the photo endpoint returns an image |
| **Authentication** | None (SYS-02) |
| **Pagination and limits** | None. Lists are always returned completely |

## 3. Message format

Every answer has a `meta` and a `data` section. An error has `error` instead of `data`. Requests use the same format, but printing only reads the `data` section.

```text
Response
├── meta
│   ├── message_id      text, UUID, unique per message
│   ├── message_type    text, e.g. print_job_list
│   ├── source          text, always "printing"
│   ├── sent_at         timestamp
│   └── version         integer, always 1
├── data                the data object of the endpoint, or
└── error
    ├── code            text, see section 6
    ├── message         text, explains what went wrong
    └── details *       only for VALIDATION_ERROR, and not always
```

A `*` means a collection: zero or more of the object.

## 4. Endpoints

| Method | Path | What it does | Use case | Requirement or story |
| --- | --- | --- | --- | --- |
| GET | `/print-jobs` | Print jobs of one order, or of all orders | View print job list, Check print job status | PR-08, US-PR-03, US-PR-12 |
| POST | `/print-jobs` | New print job for one order line | Receive print job | PR-01 |
| GET | `/print-jobs/{id}` | One print job with everything needed to print it | View print job list | US-PR-04 |
| GET | `/print-jobs/{id}/photo` | The customer photo | View print job list | US-PR-04 |
| POST | `/print-jobs/blanks-ready` | The blanks of an order arrived | Mark blanks ready | WH-09 |
| POST | `/print-jobs/{id}/start` | Start printing | Start printing | US-PR-05 |
| POST | `/print-jobs/{id}/printed` | Mark as printed, and book DHL when the order is complete | Mark printed / ready to ship | US-PR-06, US-PR-09 |
| POST | `/print-jobs/breakdown` | Report a machine breakdown | Report machine breakdown | US-PR-07 |
| POST | `/print-jobs/repaired` | Report that the machine is repaired | Report repair | US-PR-08 |

`GET /health` (without `/api`) returns `{ "status": "ok", "service": "printing-service" }` with the environment, to check that the service runs.

`{id}` is the `print_job_id`, a whole number of 1 or more. Something else gives `400 VALIDATION_ERROR`.

### 4.1 GET /print-jobs

Query: `order_number` (optional). Without it, the print jobs of all orders are returned. Oldest first. An order without print jobs gives an empty list.

```text
data
└── print_jobs *        Print Job
```

```json
{
  "meta": { "message_id": "b3f1c2e4-7a9d-4c1e-9f0a-2d6e8b5c4a11", "message_type": "print_job_list", "source": "printing", "sent_at": "2026-12-20T10:00:00.000Z", "version": 1 },
  "data": {
    "print_jobs": [
      {
        "print_job_id": 73, "print_number": "PRN-000073", "order_number": "ORD-2026-000123", "line_number": 1,
        "sku": "SKU02LW", "status": "ready_to_print", "status_label": "Ready to print",
        "shipment_id": null, "expected_repair_at": null,
        "photo_file_name": "cb97955e-c81d-4e68-a748-1cff269f74ae.jpg", "has_photo": true,
        "updated_at": "2026-12-20T09:30:00.000Z"
      }
    ]
  }
}
```

The examples below leave out `meta`, because it always looks like this.

### 4.2 POST /print-jobs

The web shop sends one request per order line (`create_print_job`). Request:

```json
"data": {
  "order_number": "ORD-2026-000123",
  "line_number": 1,
  "sku": "SKU02LW",
  "product_type": "Mug",
  "size": "L",
  "quantity": 2,
  "photo_url": "http://webshop:3001/api/uploads/cb97955e-c81d-4e68-a748-1cff269f74ae.jpg",
  "text": "Happy birthday Mia!",
  "delivery_address": {
    "recipient_name": "Fiona de Vries", "street": "Edisonweg", "house_number": "4",
    "postal_code": "4382 NW", "city": "Vlissingen", "country": "NL"
  }
}
```

`size`, `photo_url` and `text` can be `null`. `photo_url` and `text` can also be left out.

Response `201`:

```json
"data": { "print_job_id": 73, "status": "waiting_for_blanks" }
```

| Error | When |
| --- | --- |
| `400 VALIDATION_ERROR` | A field is missing or wrong |
| `409 DUPLICATE` | There is already a print job for this order line. The web shop treats this as delivered |

### 4.3 GET /print-jobs/{id}

```text
data
└── print_job           Print Job Detail
```

```json
"data": {
  "print_job": {
    "print_job_id": 73, "print_number": "PRN-000073", "order_number": "ORD-2026-000123", "line_number": 1,
    "sku": "SKU02LW", "status": "ready_to_print", "status_label": "Ready to print",
    "shipment_id": null, "expected_repair_at": null,
    "photo_file_name": "cb97955e-c81d-4e68-a748-1cff269f74ae.jpg", "has_photo": true,
    "updated_at": "2026-12-20T09:30:00.000Z",
    "product_type": "Mug", "size": "L", "quantity": 2, "text": "Happy birthday Mia!"
  }
}
```

A print job that does not exist gives `404 NOT_FOUND`.

### 4.4 GET /print-jobs/{id}/photo

Returns the image itself, not JSON. `Content-Type` is the type of the photo, e.g. `image/jpeg`. Printing gets the photo from the web shop at that moment and does not store it.

| Error | When |
| --- | --- |
| `404 NOT_FOUND` | The print job does not exist |
| `404 NO_PHOTO` | The customer did not add a photo |
| `502 PHOTO_NOT_AVAILABLE` | The web shop cannot be reached within 5 seconds, or does not have the photo |

### 4.5 POST /print-jobs/blanks-ready

DHL calls this when it delivered the blanks at the print shop. Request:

```json
"data": { "order_number": "ORD-2026-000123" }
```

All print jobs of the order with status `waiting_for_blanks` change to `ready_to_print`. `ready_to_print` in the answer is the number of print jobs that changed:

```json
"data": { "order_number": "ORD-2026-000123", "ready_to_print": 2 }
```

Calling it twice changes nothing: the second answer has `0`. An order without print jobs gives `404 NOT_FOUND`.

### 4.6 POST /print-jobs/{id}/start

No body. The status changes from `ready_to_print` to `started`, and the Control Tower is told.

```text
data
├── print_job                 Print Job
├── control_tower_notified    boolean
└── warning                   text, or null
```

| Error | When |
| --- | --- |
| `404 NOT_FOUND` | The print job does not exist |
| `409 INVALID_STATUS` | The status is not `ready_to_print` |

### 4.7 POST /print-jobs/{id}/printed

No body. The status changes from `started` to `printed`. Only when this was the **last** print job of the order, printing books one shipment at DHL for the whole order. After the booking it tells the Control Tower.

```text
data
├── print_job                 Print Job
├── jobs_still_to_print       integer, other print jobs of the order that are not printed yet
├── dhl_booked                boolean
├── control_tower_notified    boolean
└── warning                   text, or null
```

```json
"data": {
  "print_job": {
    "print_job_id": 73, "print_number": "PRN-000073", "order_number": "ORD-2026-000123", "line_number": 1,
    "sku": "SKU02LW", "status": "printed", "status_label": "Printed / ready to ship",
    "shipment_id": "SHP-000312", "expected_repair_at": null,
    "photo_file_name": "cb97955e-c81d-4e68-a748-1cff269f74ae.jpg", "has_photo": true,
    "updated_at": "2026-12-20T10:30:00.000Z"
  },
  "jobs_still_to_print": 0,
  "dhl_booked": true,
  "control_tower_notified": true,
  "warning": null
}
```

What the answer means:

| `jobs_still_to_print` | `dhl_booked` | `control_tower_notified` | Meaning |
| --- | --- | --- | --- |
| 1 or more | `false` | `false` | The order is not complete yet. Nothing is sent, and `warning` is `null` |
| 0 | `true` | `true` | The order is ready to ship |
| 0 | `true` | `false` | Booked. The Control Tower is told automatically later |
| 0 | `false` | `false` | DHL cannot be reached. The booking and the event follow automatically |

| Error | When |
| --- | --- |
| `404 NOT_FOUND` | The print job does not exist |
| `409 INVALID_STATUS` | The status is not `started` |

### 4.8 POST /print-jobs/breakdown

Request, with at least one print job and a repair time in the future:

```json
"data": { "print_job_ids": [73, 74], "expected_repair_at": "2026-12-20T14:00:00Z" }
```

The print jobs get the status `machine_breakdown`. They all change, or none.

```text
data
├── print_jobs *              Print Job
├── control_tower_notified    boolean
└── warning                   text, or null
```

| Error | When |
| --- | --- |
| `400 VALIDATION_ERROR` | No print job was chosen, or the repair time is missing, wrong or in the past |
| `404 NOT_FOUND` | One of the print jobs does not exist |
| `409 INVALID_STATUS` | One of the print jobs is already printed or already has a breakdown |

### 4.9 POST /print-jobs/repaired

Request, with at least one print job:

```json
"data": { "print_job_ids": [73, 74] }
```

Every print job goes back to the status it had before the breakdown. They all change, or none.

```text
data
├── print_jobs *              Print Job
├── repaired_order_numbers *  text, the orders that have no broken print job left
├── control_tower_notified    boolean
└── warning                   text, or null
```

The Control Tower is only told about the orders in `repaired_order_numbers`. When that list is empty there is nothing to tell, and `control_tower_notified` is `true`.

| Error | When |
| --- | --- |
| `400 VALIDATION_ERROR` | No print job was chosen |
| `404 NOT_FOUND` | One of the print jobs does not exist |
| `409 INVALID_STATUS` | One of the print jobs has no machine breakdown |

For 4.6 to 4.9: when the Control Tower or DHL cannot be reached, the answer is still `200` with the reason in `warning`. The change is saved and the message is sent again automatically (section 7).

## 5. Logical data dictionary

### Print Job

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `print_job_id` | Integer, 1 or more | Unique, made by printing |
| `print_number` | Text | Unique, `PRN-` + the id in 6 digits, e.g. `PRN-000073` |
| `order_number` | Text | From the web shop, e.g. `ORD-2026-000123` |
| `line_number` | Integer, 1 or more | Position in the order, unique per order |
| `sku` | Text | The product, e.g. `SKU02LW` |
| `status` | Text | See Print Job Status |
| `status_label` | Text | Readable name of the status |
| `shipment_id` | Text, or null | From DHL, e.g. `SHP-000312`. Null until DHL is booked |
| `expected_repair_at` | Timestamp, or null | Only filled during a machine breakdown |
| `photo_file_name` | Text, or null | The photo file that was used. Null without a photo, and for the demo print job with a photo |
| `has_photo` | Boolean | `true` when the customer added a photo |
| `updated_at` | Timestamp | Last change |

### Print Job Detail

Every attribute of Print Job, plus:

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `product_type` | Text | Product name, e.g. Mug |
| `size` | Text, or null | Category, e.g. S, M, L. Null for a product without a size |
| `quantity` | Integer, 1 or more | How many to print |
| `text` | Text, or null | Exactly as the customer entered it |

### Print Job Status

| `status` | `status_label` | Next status |
| --- | --- | --- |
| `waiting_for_blanks` | Waiting for blanks | `ready_to_print` |
| `ready_to_print` | Ready to print | `started` |
| `started` | Started | `printed` |
| `printed` | Printed / ready to ship | None |
| `machine_breakdown` | Machine breakdown | Back to the status before the breakdown |

Every status except `printed` can change to `machine_breakdown`.

### Address

Used in `delivery_address` and `pickup_address`. Every attribute is required.

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `recipient_name` | Text | Who receives the package |
| `street` | Text | |
| `house_number` | Text | Text, because of numbers like `4a` |
| `postal_code` | Text | |
| `city` | Text | |
| `country` | Text | Country code, e.g. `NL` |

Timestamps are ISO 8601 in UTC, e.g. `2026-12-20T10:30:00.000Z`.

## 6. Errors

```json
"error": {
  "code": "VALIDATION_ERROR",
  "message": "One or more fields are missing or have the wrong format",
  "details": [ { "field": "order_number", "message": "order_number must look like ORD-2026-000123" } ]
}
```

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | A field is missing or has the wrong format. `details` usually lists the `field` and a `message` |
| 404 | `NOT_FOUND` | The print job or the order does not exist |
| 404 | `NO_PHOTO` | The print job has no photo |
| 409 | `DUPLICATE` | There is already a print job for this order line |
| 409 | `INVALID_STATUS` | The current status does not allow this action |
| 502 | `PHOTO_NOT_AVAILABLE` | The web shop did not give the photo |
| 500 | `INTERNAL_ERROR` | Anything unexpected |

## 7. Messages printing sends

Printing saves every message first and then sends it. When the receiver cannot be reached, the message is sent again every 10 seconds with the same `message_id`.

| `message_type` | To | `data` fields | When |
| --- | --- | --- | --- |
| `print_started` | Control Tower, `POST /api/events` | `order_number`, `print_job_id` | Printing started |
| `printed` | Control Tower, `POST /api/events` | `order_number`, `print_job_ids` | DHL is booked for the whole order. Once per order |
| `print_breakdown` | Control Tower, `POST /api/events` | `affected_order_numbers`, `affected_print_job_ids`, `expected_repair_at` | A machine breakdown was reported |
| `print_repaired` | Control Tower, `POST /api/events` | `affected_order_numbers`, `affected_print_job_ids` | A repair was reported, for orders without a broken print job left |
| `create_booking` | DHL, `POST /api/bookings` | `order_number`, `product_type`, `size`, `weight_kg`, `pickup_address`, `delivery_address` | The last print job of an order is printed. Once per order |

For an order with different products, `product_type` and `size` are lists in one text, e.g. `Mug, T-shirt`. A product without a size is sent as `one size`. `weight_kg` is the total weight of the order.

```json
{
  "meta": { "message_id": "5d0c1b8e-2f47-4c59-9a36-7e1f0b2c9d48", "message_type": "create_booking", "source": "printing", "sent_at": "2026-12-20T10:30:00.000Z", "version": 1 },
  "data": {
    "order_number": "ORD-2026-000123",
    "product_type": "Mug",
    "size": "L",
    "weight_kg": 1.6,
    "pickup_address": { "recipient_name": "PRINTZ print shop", "street": "Printweg", "house_number": "1", "postal_code": "4381 AA", "city": "Vlissingen", "country": "NL" },
    "delivery_address": { "recipient_name": "Fiona de Vries", "street": "Edisonweg", "house_number": "4", "postal_code": "4382 NW", "city": "Vlissingen", "country": "NL" }
  }
}
```

Printing also asks other services for information:

| Request | To | When |
| --- | --- | --- |
| `GET /api/shipments?order_number=...&leg=print_to_customer` | DHL | Before every booking. When the order already has a shipment, printing uses it and does not book again |
| `GET` on the `photo_url` of the print job | Web Shop | When the photo of a print job is opened |
