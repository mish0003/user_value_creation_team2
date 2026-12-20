# API Specification: Warehouse Service

Version 1 of the API. This document describes every endpoint of the warehouse service, the data objects in its messages and the messages it sends to other services. The general rules for all services are in `contracts.md`.

## 1. About

The warehouse API gives access to the stock of GIFTS-4-U in Middelburg. With it you can look up products and stock, reserve stock for an order, send blanks to printing, order new blanks from Hong Kong and register what arrives.

| Who uses it | What for |
| --- | --- |
| Web Shop | Product list, availability check, reserving stock |
| Control Tower | Stock levels, reservation status, changing the reorder settings |
| Warehouse page | Everything a warehouse employee does |
| DHL | Reporting that a purchase order arrived. The endpoint is ready, but DHL does not call it yet |

## 2. Access

| | |
| --- | --- |
| **Base URL in Docker** | `http://warehouse:3002/api` |
| **Base URL on your own laptop** | `http://localhost:3002/api` |
| **Through the API gateway (frontends)** | `http://localhost:3000/warehouse/api` |
| **Format** | JSON, `Content-Type: application/json`, field names in `snake_case` |
| **Authentication** | None (SYS-02). Only the reorder settings need a `role` in the request |
| **Pagination and limits** | None. Lists are always returned completely |

## 3. Message format

Every answer has a `meta` and a `data` section. An error has `error` instead of `data`. Requests use the same format, but the warehouse only reads the `data` section.

```text
Response
├── meta
│   ├── message_id      text, UUID, unique per message
│   ├── message_type    text, e.g. product_list
│   ├── source          text, always "warehouse"
│   ├── sent_at         timestamp
│   └── version         integer, always 1
├── data                the data object of the endpoint, or
└── error
    ├── code            text, see section 6
    ├── message         text, explains what went wrong
    └── details *       only for some errors
```

A `*` means a collection: zero or more of the object.

## 4. Endpoints

| Method | Path | What it does | Use case | Requirement |
| --- | --- | --- | --- | --- |
| GET | `/products` | Product list for the web shop | Provide Stock Levels | WH-13 |
| GET | `/stock` | Full stock picture of every SKU | Provide Stock Levels, View & Correct Stock | WH-02, WH-10 |
| GET | `/stock/availability` | Is there enough stock? Reserves nothing | Provide Stock Levels | WH-03 |
| POST | `/stock/corrections` | Set the stock on hand to the counted quantity | View & Correct Stock | WH-16 |
| PUT | `/stock/{sku}/reorder-settings` | Change the reorder point and quantity | Change Reorder Point & Quantity | WH-07 |
| POST | `/reservations` | Reserve all lines of an order, or none | Check & Reserve Stock for Order | WH-04 |
| GET | `/reservations` | Reservations of one order, or of all orders | Provide Reservation Status | WH-14, WH-15 |
| DELETE | `/reservations/{reservation_ref}` | Give the stock of one line back | Release Reservation | WH-04 |
| POST | `/orders/{order_number}/sent-to-print` | Pick the blanks and book DHL | Send Blanks to Print | WH-09 |
| GET | `/purchase-orders` | Purchase orders to Hong Kong | Register Goods Receipt | WH-08 |
| POST | `/purchase-orders` | Order blanks from Hong Kong by hand | Create Purchase Order | |
| POST | `/purchase-orders/{po_number}/arrived` | Mark a purchase order as arrived | | |
| POST | `/purchase-orders/{po_number}/receipt` | Register what arrived | Register Goods Receipt | WH-08 |
| GET | `/alerts` | Low-stock and quantity mismatch alerts | Raise Low-Stock Alert, Raise Quantity Mismatch Alert | WH-05 |

`GET /health` (without `/api`) returns `{ "status": "ok", "service": "warehouse" }` with the environment, to check that the service runs.

### 4.1 GET /products

Returns only the SKUs on the client's product list, sorted by SKU.

```text
data
└── products *          Product
```

```json
{
  "meta": { "message_id": "b3f1c2e4-7a9d-4c1e-9f0a-2d6e8b5c4a11", "message_type": "product_list", "source": "warehouse", "sent_at": "2026-12-20T10:00:00.000Z", "version": 1 },
  "data": {
    "products": [
      { "sku": "SKU02LW", "name": "Mug", "size": "L", "colour": "White", "unit_price_cents": 1295, "available_quantity": 38 }
    ]
  }
}
```

The examples below leave out `meta`, because it always looks like this.

### 4.2 GET /stock

Returns every SKU, also the ones that are not on the product list.

```text
data
└── stock *             Stock Row
```

```json
"data": {
  "stock": [
    {
      "sku": "SKU02LW", "name": "Mug", "size": "L", "colour": "White", "unit_price_cents": 1295,
      "available_quantity": 38, "quantity_on_hand": 40, "quantity_reserved": 2,
      "quantity_in_transit": 300, "quantity_hong_kong": 200, "quantity_owned": 540,
      "reorder_point": 20, "reorder_quantity": 200, "below_reorder_point": false,
      "on_product_list": true, "low_stock_alert_open": false, "updated_at": "2026-12-20T09:30:00.000Z"
    }
  ]
}
```

### 4.3 GET /stock/availability

Query: `sku` (required) and `quantity` (required, 1 or more). Example: `/stock/availability?sku=SKU02LW&quantity=50`

```json
"data": { "sku": "SKU02LW", "requested": 50, "available_quantity": 38, "shortfall": 12 }
```

`shortfall` is 0 when there is enough stock. A SKU that is not on the product list gives `404 NOT_FOUND`.

### 4.4 POST /stock/corrections

Request:

```json
"data": { "sku": "SKU01MW", "quantity_on_hand": 5, "operator_id": "Jan de Vries" }
```

`operator_id` is optional. The quantity cannot be lower than the reserved stock (`409 INSUFFICIENT_STOCK`).

```text
data
├── stock                        Stock Row
├── previous_quantity_on_hand    integer
├── quantity_change              integer, negative when the stock went down
├── low_stock_message_sent       true when the Control Tower was told about low stock
├── low_stock_resolved_sent      true when the Control Tower was told that the stock is back
└── warning                      text, or null
```

### 4.5 PUT /stock/{sku}/reorder-settings

Request:

```json
"data": { "reorder_point": 20, "reorder_quantity": 80, "role": "supervisor" }
```

`role` is `operator` or `supervisor`. An operator gets `403 FORBIDDEN`.

```text
data
├── stock                        Stock Row
├── previous_reorder_point       integer
├── previous_reorder_quantity    integer
├── low_stock_message_sent       boolean, see 4.4
├── low_stock_resolved_sent      boolean, see 4.4
└── warning                      text, or null
```

### 4.6 POST /reservations

Request:

```json
"data": {
  "order_number": "ORD-2026-000123",
  "lines": [ { "line_number": 1, "sku": "SKU02LW", "quantity": 2 } ]
}
```

Response `201`:

```text
data
├── order_number        text
└── reservations *
    ├── line_number     integer
    ├── reservation_ref text
    ├── sku             text
    └── quantity        integer
```

```json
"data": {
  "order_number": "ORD-2026-000123",
  "reservations": [ { "line_number": 1, "reservation_ref": "RES-000005", "sku": "SKU02LW", "quantity": 2 } ]
}
```

| Error | When |
| --- | --- |
| `400 VALIDATION_ERROR` | A field is missing or wrong, a line number appears twice, or a SKU is not on the product list |
| `409 DUPLICATE` | The order was already reserved |
| `409 INSUFFICIENT_STOCK` | Not enough stock. Nothing is reserved. `details` has `sku`, `requested` and `available` per short SKU |

### 4.7 GET /reservations

Query: `order_number` (optional). Without it, the reservations of all orders are returned. An order without reservations gives `404 NOT_FOUND`.

```text
data
└── reservations *      Reservation
```

```json
"data": {
  "reservations": [
    { "reservation_ref": "RES-000005", "order_number": "ORD-2026-000123", "line_number": 1, "sku": "SKU02LW", "quantity": 2, "status": "reserved", "updated_at": "2026-12-20T10:00:00.000Z" }
  ]
}
```

### 4.8 DELETE /reservations/{reservation_ref}

Response `204` without a body. Releasing the same reservation twice also gives `204`.

| Error | When |
| --- | --- |
| `404 NOT_FOUND` | The reservation does not exist |
| `409 INVALID_STATUS` | The blanks were already sent to print |

### 4.9 POST /orders/{order_number}/sent-to-print

The body is optional: `"data": { "operator_id": "Jan de Vries" }`

```text
data
├── order_number              text
├── reservations *            Reservation
├── dhl_booked                boolean
├── dhl_shipment_id           text, or null
├── control_tower_notified    boolean
└── warning                   text, or null
```

```json
"data": {
  "order_number": "ORD-2026-000123",
  "reservations": [
    { "reservation_ref": "RES-000005", "order_number": "ORD-2026-000123", "line_number": 1, "sku": "SKU02LW", "quantity": 2, "status": "picked", "updated_at": "2026-12-20T10:05:00.000Z" }
  ],
  "dhl_booked": true,
  "dhl_shipment_id": "SHP-000312",
  "control_tower_notified": true,
  "warning": null
}
```

| Error | When |
| --- | --- |
| `404 NOT_FOUND` | The order has no reservations |
| `409 DUPLICATE` | The order was already sent to print |
| `409 INVALID_STATUS` | Every line of the order was released |

When DHL or the Control Tower cannot be reached, the answer is still `200`, with the reason in `warning`.

### 4.10 GET /purchase-orders

Query: `open` (optional). `open=true` leaves out the purchase orders that were already received. Newest first.

```text
data
└── purchase_orders *         Purchase Order
    └── lines *               Purchase Order Line
```

```json
"data": {
  "purchase_orders": [
    {
      "po_number": "PO-2026-000046", "status": "SENT_TO_SUPPLIER", "trigger_type": "AUTO_ROP",
      "expected_delivery": null, "created_at": "2026-11-28T02:00:00.000Z",
      "lines": [ { "line_number": 1, "sku": "SKU03MP", "requested_quantity": 150, "received_quantity": null } ]
    }
  ]
}
```

### 4.11 POST /purchase-orders

Request, with a quantity from 1 to 100,000:

```json
"data": { "sku": "SKU03MP", "quantity": 50 }
```

Response `201`:

```text
data
├── purchase_order            Purchase Order
├── hong_kong_notified        boolean
└── warning                   text, or null
```

The status is `SENT_TO_SUPPLIER` when Hong Kong accepted the purchase order, and `PENDING` while it did not. A SKU that is not on the product list gives `404 NOT_FOUND`.

### 4.12 POST /purchase-orders/{po_number}/arrived

The body is optional: `"data": { "shipment_id": "SHP-000301" }`. The answer has the `purchase_order` with status `ARRIVED`. Calling it twice changes nothing.

| Error | When |
| --- | --- |
| `404 NOT_FOUND` | The purchase order does not exist |
| `409 INVALID_STATUS` | The purchase order was already received |

### 4.13 POST /purchase-orders/{po_number}/receipt

Request. Every line of the purchase order is needed, with quantity 0 when nothing of it arrived. At least one line must be 1 or more.

```json
"data": {
  "lines": [ { "line_number": 1, "sku": "SKU03MP", "quantity": 148 } ],
  "operator_id": "Jan de Vries"
}
```

```text
data
├── po_number                 text
├── received_at               timestamp
├── lines *
│   ├── line_number           integer
│   ├── sku                   text
│   ├── requested_quantity    integer
│   ├── received_quantity     integer
│   └── quantity_mismatch     true when it differs from the ordered quantity
├── control_tower_notified    boolean
├── warning                   text, or null
└── quantity_mismatches       integer, number of lines with a difference
```

```json
"data": {
  "po_number": "PO-2026-000046",
  "received_at": "2026-12-20T10:30:00.000Z",
  "lines": [ { "line_number": 1, "sku": "SKU03MP", "requested_quantity": 150, "received_quantity": 148, "quantity_mismatch": true } ],
  "control_tower_notified": true,
  "warning": null,
  "quantity_mismatches": 1
}
```

| Error | When |
| --- | --- |
| `400 VALIDATION_ERROR` | A line is missing, does not exist or has another SKU, or every quantity is 0 |
| `404 NOT_FOUND` | The purchase order does not exist |
| `409 DUPLICATE` | The purchase order was already received |

### 4.14 GET /alerts

Query: `open` (optional). `open=true` returns only the alerts that are not resolved. Newest first.

```text
data
└── alerts *                  Alert
```

```json
"data": {
  "alerts": [
    { "alert_id": 1, "sku": "SKU03MP", "alert_type": "LOW_STOCK", "severity": "WARNING", "message": "Available stock of SKU03MP (8) is below its reorder point (15)", "is_resolved": false, "created_at": "2026-12-20T10:00:00.000Z" }
  ]
}
```

## 5. Logical data dictionary

### Product

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `sku` | Text | `SKU` + 2-digit product number + size letter + colour letter, e.g. `SKU02LW` |
| `name` | Text | Product name, e.g. Mug |
| `size` | Text, or null | Category, e.g. S, M, L |
| `colour` | Text, or null | Category, e.g. White |
| `unit_price_cents` | Integer | Money in whole euro cents: 1295 = € 12.95 |
| `available_quantity` | Integer | Calculated: `quantity_on_hand` - `quantity_reserved` |

### Stock Row

Every attribute of Product, plus:

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `quantity_on_hand` | Integer, 0 or more | In the Middelburg warehouse |
| `quantity_reserved` | Integer, 0 or more | On hand, but promised to an order |
| `quantity_in_transit` | Integer, 0 or more | Dispatched by Hong Kong, not received yet |
| `quantity_hong_kong` | Integer, 0 or more | Ordered, still at the supplier |
| `quantity_owned` | Integer | Calculated: on hand + in transit + Hong Kong |
| `reorder_point` | Integer, 0 or more | Below this available quantity the stock is low |
| `reorder_quantity` | Integer, 1 or more | How many to order from Hong Kong |
| `below_reorder_point` | Boolean | Calculated: `available_quantity` < `reorder_point` |
| `on_product_list` | Boolean | Only these SKUs are sold in the web shop |
| `low_stock_alert_open` | Boolean | The low stock was already reported |
| `updated_at` | Timestamp | Last change |

### Reservation

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `reservation_ref` | Text | Unique, e.g. `RES-000881` |
| `order_number` | Text | From the web shop, e.g. `ORD-2026-000123` |
| `line_number` | Integer, 1 or more | Position in the order, unique per order |
| `sku` | Text | See Product |
| `quantity` | Integer, 1 or more | Number of blanks |
| `status` | Text | `reserved`, `picked` or `released` |
| `updated_at` | Timestamp | Last change |

### Purchase Order

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `po_number` | Text | Unique, made by the warehouse, e.g. `PO-2026-000045` |
| `status` | Text | `PENDING`, `SENT_TO_SUPPLIER`, `ARRIVED` or `RECEIVED`. `IN_TRANSIT` only exists in the demo data |
| `trigger_type` | Text | `MANUAL_OVERRIDE` (made by hand). `AUTO_ROP` only exists in the demo data |
| `expected_delivery` | Date, or null | `YYYY-MM-DD` |
| `created_at` | Timestamp | |
| `lines` | Collection | One or more Purchase Order Lines |

### Purchase Order Line

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `line_number` | Integer, 1 or more | Position on the purchase order |
| `sku` | Text | See Product |
| `requested_quantity` | Integer | Ordered quantity |
| `received_quantity` | Integer, or null | Null until the goods are received |

### Alert

| Attribute | Type | Meaning and limits |
| --- | --- | --- |
| `alert_id` | Integer | Unique |
| `sku` | Text, or null | The SKU the alert is about |
| `alert_type` | Text | `LOW_STOCK` or `QUANTITY_MISMATCH` |
| `severity` | Text | `WARNING` |
| `message` | Text | Explains the problem |
| `is_resolved` | Boolean | `false` while the problem is open |
| `created_at` | Timestamp | |

Timestamps are ISO 8601 in UTC, e.g. `2026-12-20T10:30:00.000Z`.

## 6. Errors

```json
"error": {
  "code": "INSUFFICIENT_STOCK",
  "message": "Not enough stock for SKU02LW",
  "details": [ { "sku": "SKU02LW", "requested": 50, "available": 38 } ]
}
```

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | A field is missing or has the wrong format. `details` usually lists the `field` and a `message` |
| 403 | `FORBIDDEN` | The reorder settings were changed without the supervisor role |
| 404 | `NOT_FOUND` | The SKU, reservation, order or purchase order does not exist |
| 409 | `INSUFFICIENT_STOCK` | Not enough stock, or a correction below the reserved stock |
| 409 | `DUPLICATE` | It was already reserved, sent to print or received |
| 409 | `INVALID_STATUS` | The current status does not allow this action |
| 500 | `INTERNAL_ERROR` | Anything unexpected |

## 7. Messages the warehouse sends

The warehouse saves every message first and then sends it. When the receiver cannot be reached, the message is sent again every 10 seconds with the same `message_id`.

| `message_type` | To | `data` fields | When |
| --- | --- | --- | --- |
| `sent_to_print` | Control Tower, `POST /api/events` | `order_number` | An order was sent to print |
| `low_stock` | Control Tower, `POST /api/events` | `sku`, `available_quantity`, `reorder_point`, `reorder_quantity` | The available stock dropped below the reorder point, or its numbers changed through a warehouse action while it stays below |
| `low_stock_resolved` | Control Tower, `POST /api/events` | `sku`, `available_quantity`, `reorder_point` | The available stock is back at or above the reorder point |
| `goods_received` | Control Tower, `POST /api/events` | `po_number`, `lines` (`line_number`, `sku`, `quantity`), `received_at` | A goods receipt was registered |
| `create_booking` | DHL, `POST /api/bookings` | `order_number`, `leg` (`warehouse_to_printing`), `product_type`, `size`, `weight_kg` | An order was sent to print |
| `create_purchase_order` | Hong Kong, `POST /api/purchase-orders` | `po_number`, `lines` (`line_number`, `sku`, `quantity`) | A purchase order was made by hand |

```json
{
  "meta": { "message_id": "5d0c1b8e-2f47-4c59-9a36-7e1f0b2c9d48", "message_type": "goods_received", "source": "warehouse", "sent_at": "2026-12-20T10:30:00.000Z", "version": 1 },
  "data": {
    "po_number": "PO-2026-000046",
    "lines": [ { "line_number": 1, "sku": "SKU03MP", "quantity": 148 } ],
    "received_at": "2026-12-20T10:30:00.000Z"
  }
}
```
