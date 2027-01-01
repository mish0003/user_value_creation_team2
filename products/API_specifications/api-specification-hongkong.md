# API Specification: Hong Kong Supplier Service

Version 1 of the API. This document describes every endpoint of the Hong Kong supplier service, the data objects in its messages and the messages it sends to other services. The general rules for all services are in `contracts.md`.

## 1. About

The Hong Kong API gives access to the purchase orders that the warehouse sends to the supplier in Hong Kong. With it you can send a new purchase order, follow its status, and do everything the supplier employee does: dispatch a purchase order (also with fewer units than ordered), send the dispatch notice again, place a shipment on customs hold and release it, and change the lead time.

| Who uses it | What for |
| --- | --- |
| Warehouse | Sending a new purchase order when the stock of a SKU is below its re-order point |
| Hong Kong page | Everything the supplier employee does |
| Any service | The status of one purchase order, by its `po_number` (HK-08) |

## 2. Access

| | |
| --- | --- |
| **Base URL in Docker** | `http://hongkong:3003/api` |
| **Base URL on your own laptop** | `http://localhost:3003/api` |
| **Through the API gateway (frontends)** | `http://localhost:3000/hongkong/api` |
| **Format** | JSON, `Content-Type: application/json`, field names in `snake_case` |
| **Authentication** | None (SYS-02) |
| **Pagination and limits** | None. Lists are always returned completely |

## 3. Message format

Every answer has a `meta` and a `data` section. An error has `error` instead of `data`. Requests use the same format. For a new purchase order Hong Kong checks the `meta` section too; the other endpoints only read the body fields.

```text
Response
├── meta
│   ├── message_id      text, UUID, unique per message
│   ├── message_type    text, e.g. purchase_order_list
│   ├── source          text, always "hongkong"
│   ├── sent_at         timestamp
│   └── version         integer, always 1
├── data                the data object of the endpoint, or
└── error
    ├── code            text, see section 6
    ├── message         text, explains what went wrong
    └── details *       the wrong fields, or the po_number of a duplicate
```

A `*` means a collection: zero or more of the object.

## 4. Endpoints

| Method | Path | What it does | Use case | Requirement or story |
| --- | --- | --- | --- | --- |
| GET | `/purchase-orders` | All purchase orders, newest first | View purchase orders | HK-03 |
| POST | `/purchase-orders` | New purchase order from the warehouse | Receive purchase order | HK-01, HK-02, US-HK-02 |
| GET | `/purchase-orders/{po_number}` | One purchase order with its shipments | Provide purchase order status | HK-08, US-HK-04 |
| POST | `/purchase-orders/{po_number}/dispatch` | Dispatch, in full or with fewer units | Dispatch shipment, Dispatch partial quantity | HK-03, HK-06, US-HK-07, US-HK-11 |
| POST | `/purchase-orders/{po_number}/dispatch-notice` | Send the waiting messages right now | Dispatch shipment | HK-03 |
| POST | `/purchase-orders/{po_number}/customs-hold` | Place the shipment on customs hold | Report customs hold | HK-04, US-HK-09 |
| POST | `/purchase-orders/{po_number}/customs-release` | Release the shipment from customs | Release customs hold | HK-04, US-HK-10 |
| GET | `/settings` | The lead time | Set lead time | HK-05, US-HK-08 |
| PUT | `/settings` | Change the lead time | Set lead time | HK-05, US-HK-08 |

`GET /health` (without `/api`) returns `{ "status": "ok", "service": "hongkong" }` with the environment, to check that the service runs.

`{po_number}` must look like `PO-2026-000045`. Something else gives `400 VALIDATION_ERROR`. A purchase order that does not exist gives `404 NOT_FOUND`.

### 4.1 GET /purchase-orders

No query. All purchase orders, newest first. Without purchase orders the list is empty.

```text
data
└── purchase_orders *   Purchase Order
```

```json
{
  "meta": { "message_id": "0f6d2c3a-8b1e-4d7f-a2c9-5e4b3a2d1c0f", "message_type": "purchase_order_list", "source": "hongkong", "sent_at": "2026-12-20T10:00:00.000Z", "version": 1 },
  "data": {
    "purchase_orders": [
      {
        "po_number": "PO-2026-000045", "status": "received",
        "planned_dispatch_date": "2026-12-18", "eta": null, "dispatch_notice_sent": null,
        "lines": [
          { "line_number": 1, "sku": "SKU02LW", "quantity": 200 },
          { "line_number": 2, "sku": "SKU01SB", "quantity": 100 }
        ],
        "received_at": "2026-11-27T02:00:00.000Z", "updated_at": "2026-11-27T02:00:00.000Z"
      }
    ]
  }
}
```

The examples below leave out `meta`, because it always looks like this.

### 4.2 POST /purchase-orders

The warehouse sends a new purchase order (`create_purchase_order`, contracts.md section 5.4). Here the `meta` section is checked too: `message_id` is a UUID, `message_type` is `create_purchase_order`, `source` is filled in, `sent_at` is a timestamp and `version` is `1`. Request:

```json
{
  "meta": { "message_id": "7c1e4b2a-9d3f-4a8e-b6c5-2f1d0e9a8b7c", "message_type": "create_purchase_order", "source": "warehouse", "sent_at": "2026-12-20T02:00:00Z", "version": 1 },
  "data": {
    "po_number": "PO-2026-000047",
    "lines": [
      { "line_number": 1, "sku": "SKU02LW", "quantity": 200 },
      { "line_number": 2, "sku": "SKU03MP", "quantity": 50 }
    ]
  }
}
```

At least one line. Every `line_number` is 1 or more and appears once in the purchase order, and every `quantity` is a whole number of 1 or more.

Hong Kong sets the planned dispatch date to the day it received the purchase order plus the lead time (section 4.8). The purchase order, its lines and the `message_id` are saved in one transaction. Response `201`, the order acknowledgement (HK-02):

```json
"data": { "po_number": "PO-2026-000047", "status": "received", "planned_dispatch_date": "2027-01-10" }
```

`planned_dispatch_date` is not in contracts.md v1.1. It is an extra field, so a sender that only reads `status` keeps working.

| Error | When |
| --- | --- |
| `400 VALIDATION_ERROR` | A `meta` or `data` field is missing or wrong. `details` names each field, e.g. `data.lines.1.line_number` |
| `409 DUPLICATE` | The `message_id` or the `po_number` was received before. `details` has the `po_number`. Nothing is saved twice, so the warehouse can safely send it again |

### 4.3 GET /purchase-orders/{po_number}

```text
data                    Purchase Order Detail
```

```json
"data": {
  "po_number": "PO-2026-000044", "status": "dispatched",
  "planned_dispatch_date": "2026-11-23", "eta": "2026-12-08", "dispatch_notice_sent": true,
  "lines": [ { "line_number": 1, "sku": "SKU02LW", "quantity": 300 } ],
  "received_at": "2026-11-02T02:00:00.000Z", "updated_at": "2026-12-20T09:35:00.000Z",
  "shipments": [
    {
      "asn_number": "ASN-000044", "status": "in_customs",
      "dispatched_at": "2026-11-23T09:00:00.000Z", "eta": "2026-12-08", "dispatch_notice_sent": true,
      "customs_location": "Port of Rotterdam", "expected_release_date": "2026-12-22",
      "lines": [ { "line_number": 1, "sku": "SKU02LW", "quantity": 300 } ]
    }
  ]
}
```

### 4.4 POST /purchase-orders/{po_number}/dispatch

The *Dispatch* button. Without a body, every line ships in full. Hong Kong makes one shipment with status `in_transit` and the ETA at the warehouse (the day of dispatch plus the lead time), and the purchase order becomes `dispatched`. In the same transaction it saves the DHL booking and the dispatch notice in its outbox (section 7) and then sends them.

To ship fewer units than ordered (HK-06, *Dispatch fewer units*), send the quantity of the lines that ship less. A line that is not in the list ships in full:

```json
{ "lines": [ { "line_number": 2, "quantity": 60 } ] }
```

Every listed quantity is 1 up to the ordered quantity. It is still one shipment, and the purchase order is `dispatched` afterwards: the missing units do not follow later.

```text
data
├── purchase_order            Purchase Order
├── control_tower_notified    boolean
├── dhl_booked                boolean, or null when DHL is not set up (no DHL_URL)
└── warning                   text, or null
```

```json
"data": {
  "purchase_order": {
    "po_number": "PO-2026-000045", "status": "dispatched",
    "planned_dispatch_date": "2026-12-18", "eta": "2027-01-10", "dispatch_notice_sent": true,
    "lines": [
      { "line_number": 1, "sku": "SKU02LW", "quantity": 200 },
      { "line_number": 2, "sku": "SKU01SB", "quantity": 100 }
    ],
    "received_at": "2026-11-27T02:00:00.000Z", "updated_at": "2026-12-20T10:00:00.000Z"
  },
  "control_tower_notified": true,
  "dhl_booked": true,
  "warning": null
}
```

What the answer means:

| `control_tower_notified` | `dhl_booked` | Meaning |
| --- | --- | --- |
| `true` | `true` | Dispatched, the control tower knows it and DHL booked the transport to the warehouse |
| `false` | `true` | Dispatched and booked. The control tower is told automatically later |
| `true` | `false` | Dispatched. DHL books the transport automatically later |
| `false` | `false` | Dispatched. Both messages follow automatically |

| Error | When |
| --- | --- |
| `400 VALIDATION_ERROR` | A line is not on the purchase order, is listed twice, or its quantity is not 1 up to the ordered quantity. Nothing is saved |
| `404 NOT_FOUND` | The purchase order does not exist |
| `409 DUPLICATE` | The purchase order was already dispatched |

### 4.5 POST /purchase-orders/{po_number}/dispatch-notice

The *Resend* button. No body. The outbox already sends a waiting message every 10 seconds; this sends every waiting message right now. The dispatch notice keeps its `message_id`, so the control tower never shows it twice.

The answer is the same as in 4.4, with `dhl_booked` always `null`, because Resend does not book.

| Error | When |
| --- | --- |
| `404 NOT_FOUND` | The purchase order does not exist |
| `409 INVALID_STATUS` | The purchase order is not dispatched yet |

### 4.6 POST /purchase-orders/{po_number}/customs-hold

Customs holds the shipment of the purchase order. Request:

```json
{ "customs_location": "Port of Rotterdam", "expected_release_date": "2026-12-22" }
```

`customs_location` is 1 to 100 characters. `expected_release_date` is a real date (`YYYY-MM-DD`), today or later. The shipment gets the status `in_customs` and stores both fields. In the same transaction Hong Kong saves `customs_hold` in its outbox and then sends it to the control tower.

```text
data
├── purchase_order            Purchase Order Detail
├── control_tower_notified    boolean
└── warning                   text, or null
```

| Error | When |
| --- | --- |
| `400 VALIDATION_ERROR` | The location is missing or too long, or the date is wrong or in the past |
| `404 NOT_FOUND` | The purchase order does not exist |
| `409 INVALID_STATUS` | The purchase order is not dispatched yet, or the shipment is already held |

### 4.7 POST /purchase-orders/{po_number}/customs-release

Customs releases the shipment. No body. The shipment goes back to `in_transit`, and the location and release date are cleared, because they only belong to an active hold. Hong Kong saves `customs_released` in its outbox and sends it to the control tower. The answer is the same as in 4.6.

| Error | When |
| --- | --- |
| `404 NOT_FOUND` | The purchase order does not exist |
| `409 INVALID_STATUS` | The purchase order is not dispatched yet, or the shipment is not held |

For 4.4 to 4.7: when the control tower or DHL cannot be reached, the answer is still `200` with the reason in `warning`. The change is saved and the message is sent again automatically (section 7).

### 4.8 GET /settings and PUT /settings

The replenishment lead time in days (HK-05). It is used twice: planned dispatch date = day received + lead time, and ETA at the warehouse = day of dispatch + lead time.

```text
data                    Lead Time Setting
```

```json
"data": { "lead_time_days": 21, "default_lead_time_days": 21, "updated_at": null }
```

`PUT /settings` changes it. Request:

```json
{ "lead_time_days": 14 }
```

The answer is the same as for `GET`, with the new value and `updated_at`. A change applies to purchase orders that arrive after it, and to every dispatch after it. Dates that were already sent stay the same.

| Error | When |
| --- | --- |
| `400 VALIDATION_ERROR` | `lead_time_days` is missing, not a whole number, below 1 or above 120 |

## 5. Logical data dictionary

### Purchase Order

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `po_number` | Text | Unique, made by the warehouse, e.g. `PO-2026-000045`. Stored unchanged |
| `status` | Text | See Purchase Order Status |
| `planned_dispatch_date` | Date | Day received + lead time |
| `eta` | Date, or null | Arrival at the warehouse of the newest shipment. Null until dispatched |
| `dispatch_notice_sent` | Boolean, or null | `true` when the control tower got the dispatch notice, `false` while it is still waiting in the outbox, null until dispatched |
| `lines *` | Purchase Order Line | At least one |
| `received_at` | Timestamp | When Hong Kong received it |
| `updated_at` | Timestamp | Last change |

### Purchase Order Line

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `line_number` | Integer, 1 or more | Position in the purchase order, unique per purchase order |
| `sku` | Text | The product, e.g. `SKU02LW` |
| `quantity` | Integer, 1 or more | Units ordered |

### Purchase Order Detail

Every attribute of Purchase Order, plus:

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `shipments *` | Shipment | Newest first. Empty until dispatched. The prototype has at most one |

### Shipment

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `asn_number` | Text | Unique, `ASN-` + the last 6 digits of the `po_number`, e.g. `ASN-000045` |
| `status` | Text | See Shipment Status |
| `dispatched_at` | Timestamp | When the supplier pressed Dispatch |
| `eta` | Date | Arrival at the warehouse: day of dispatch + lead time |
| `dispatch_notice_sent` | Boolean | `true` when the control tower got the dispatch notice |
| `customs_location` | Text, or null | 1 to 100 characters. Only filled while held in customs |
| `expected_release_date` | Date, or null | Today or later. Only filled while held in customs |
| `lines *` | Shipment Line | What is in the shipment |

### Shipment Line

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `line_number` | Integer, 1 or more | The purchase order line |
| `sku` | Text | The product of that line |
| `quantity` | Integer, 1 or more | Units shipped. At most the ordered quantity |

### Lead Time Setting

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `lead_time_days` | Integer, 1 to 120 | The lead time in days |
| `default_lead_time_days` | Integer | Always `21` (3 weeks, HK-05) |
| `updated_at` | Timestamp, or null | Last change. Null while the default is used |

### Purchase Order Status

| `status` | Shown on the page | Next status |
| --- | --- | --- |
| `received` | To dispatch | `dispatched` |
| `dispatched` | Dispatched | None |

### Shipment Status

| `status` | Shown on the page | Next status |
| --- | --- | --- |
| `in_transit` | In transit | `in_customs` |
| `in_customs` | In customs | `in_transit` |

Timestamps are ISO 8601 in UTC, e.g. `2026-12-20T10:30:00.000Z`. Dates are `YYYY-MM-DD`.

## 6. Errors

```json
"error": {
  "code": "VALIDATION_ERROR",
  "message": "One or more fields are missing or have the wrong format",
  "details": [ { "field": "data.po_number", "message": "po_number must look like PO-2026-000045" } ]
}
```

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | A field is missing or has the wrong format, or the body is not valid JSON. `details` lists the `field` and a `message` |
| 404 | `NOT_FOUND` | The purchase order does not exist |
| 409 | `DUPLICATE` | The purchase order was already received, or already dispatched |
| 409 | `INVALID_STATUS` | The current status does not allow this action |
| 500 | `INTERNAL_ERROR` | Anything unexpected |

## 7. Messages Hong Kong sends

Hong Kong saves every message in its outbox first, in the same transaction as the change, and then sends it. When the receiver cannot be reached, the message is sent again every 10 seconds, and when the service starts, with the same `message_id`.

| `message_type` | To | `data` fields | When |
| --- | --- | --- | --- |
| `po_dispatched` | Control Tower, `POST /api/events` | `po_number`, `lines`, `dispatched_at`, `eta` | A purchase order is dispatched |
| `customs_hold` | Control Tower, `POST /api/events` | `po_number`, `asn_number`, `lines`, `customs_location`, `expected_release_date`, `held_at` | A shipment is placed on customs hold |
| `customs_released` | Control Tower, `POST /api/events` | `po_number`, `asn_number`, `lines`, `released_at` | A shipment is released from customs |
| `create_booking` | DHL, `POST /api/bookings` | `order_number`, `leg`, `product_type`, `size`, `weight_kg`, `pickup_address`, `delivery_address` | A purchase order is dispatched. Only when `DHL_URL` is set |

In `po_dispatched`, `eta` is sent as a timestamp at midnight UTC, because the control tower expects timestamps in events. A line that was shipped short also has `ordered_quantity`, so the control tower sees what is missing. The `message_id` of `po_dispatched` is stored on the shipment.

```json
{
  "meta": { "message_id": "3a7e9c1d-5b2f-4e8a-9d6c-1f0b2e3d4c5a", "message_type": "po_dispatched", "source": "hongkong", "sent_at": "2026-12-20T10:00:00.100Z", "version": 1 },
  "data": {
    "po_number": "PO-2026-000045",
    "lines": [
      { "line_number": 1, "sku": "SKU02LW", "quantity": 200 },
      { "line_number": 2, "sku": "SKU01SB", "quantity": 60, "ordered_quantity": 100 }
    ],
    "dispatched_at": "2026-12-20T10:00:00.000Z",
    "eta": "2027-01-10T00:00:00Z"
  }
}
```

In `create_booking`, `order_number` is the `po_number`, `leg` is always `hk_to_warehouse` and `size` is always `L` (blanks travel in bulk cartons). `weight_kg` is an estimate, because Hong Kong has no weights: 0.5 kg per unit, at least 1 kg.

```json
{
  "meta": { "message_id": "8b2d4f6a-1c3e-4a5b-9e7d-0f1a2b3c4d5e", "message_type": "create_booking", "source": "hongkong", "sent_at": "2026-12-20T10:00:00.100Z", "version": 1 },
  "data": {
    "order_number": "PO-2026-000045",
    "leg": "hk_to_warehouse",
    "product_type": "Blanks: SKU02LW × 200, SKU01SB × 100",
    "size": "L",
    "weight_kg": 150,
    "pickup_address": { "recipient_name": "Hong Kong Supplier", "street": "Harbour Road", "house_number": "88", "postal_code": "999077", "city": "Hong Kong", "country": "HK" },
    "delivery_address": { "recipient_name": "NL Warehouse", "street": "Havenweg", "house_number": "5", "postal_code": "4381 AA", "city": "Vlissingen", "country": "NL" }
  }
}
```

Hong Kong also asks DHL for information:

| Request | To | When |
| --- | --- | --- |
| `GET /api/shipments?order_number=...&leg=hk_to_warehouse` | DHL | Before every booking. DHL does not recognise a repeated message, so when the purchase order already has a shipment, Hong Kong does not book again |
