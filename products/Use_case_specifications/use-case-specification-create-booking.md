# Use Case Specification: Create Transport Booking (DHL)

How the DHL service handles a transport booking request from Printing.

| Field | Details |
| :--- | :--- |
| **Use Case Name** | Create Transport Booking |
| **Actor(s)** | Printing Service (primary) |
| **Summary Description** | Printing sends a booking request to DHL after an order is printed. DHL validates the request, checks daily capacity, stores the shipment with status `booked`, and returns the `shipment_id`. |
| **Priority** | Must Have |
| **Status** | Medium level of details |
| **Pre-Condition** | 1. Printing has finished the order and has `order_number`, `product_type`, `size`, `weight_kg`, `pickup_address`, and `delivery_address`. <br> 2. The DHL service and SQLite database are running. |
| **Post-Condition(s)** | 1. Shipment is saved in `shipments` with a unique `shipment_id` (e.g. `SHP-000312`) and status `booked`. <br> 2. `daily_capacity.used_slots` is incremented by 1. <br> 3. A `booked` entry is added to `shipment_logs`. <br> 4. Printing receives HTTP `201` with `shipment_id` and `status: "booked"`. <br> 5. On error: nothing is saved and `400 VALIDATION_ERROR` is returned. |
| **Basic Path** | 1. Printing sends `POST /api/bookings` with `meta.message_type = "create_booking"` and the booking fields in `data` (LSP-01, PR-05). <br> 2. DHL checks if `meta.message_id` was already processed. <br> 3. DHL validates all required fields (`order_number`, `product_type`, `size`, `weight_kg`, `pickup_address`, `delivery_address`). <br> 4. DHL reserves a slot in `daily_capacity` and sets the initial `eta`. <br> 5. DHL generates a unique `shipment_id` (e.g. `SHP-000312`). <br> 6. DHL saves the shipment with `status = "booked"` and writes a `booked` entry to `shipment_logs`. <br> 7. DHL returns HTTP `201` with `shipment_id` and `status` in the `meta`/`data` envelope. |
| **Alternative Path** | **A1. Duplicate message:** At step 2, `meta.message_id` is already in `shipment_logs`. DHL ignores the duplicate and returns `409 DUPLICATE`. |
| **Exception Path** | **E1. Missing or invalid fields:** At step 3, a required field is missing or invalid. DHL saves nothing and returns `400 VALIDATION_ERROR` listing the bad fields. <br> **E2. No daily capacity left:** At step 4, `used_slots >= max_slots`. DHL schedules the shipment on the next available day with a later `eta` so it can be included in a capacity shortage report (LSP-05). |
| **Business Rules** | **BR1:** DHL only receives `order_number`, `product_type`, `size`, `weight_kg`, and addresses (no pricing, route planning, or personalisation, LSP-01 / LSP-09). <br> **BR2:** All requests and responses use the `meta` / `data` JSON format with `snake_case` field names (CT-23). <br> **BR3:** `order_number` stays unchanged (`ORD-YYYY-NNNNNN`). <br> **BR4:** Every new shipment starts with status `booked`. |
| **Non-Functional Requirements** | **NF1:** Runs as a separate microservice with Svelte frontend (port `5175`), Node.js backend (port `3005`), and its own SQLite database (SYS-01). <br> **NF2:** No authentication is used on the DHL service or between services in the prototype. <br> **NF3:** Duplicate `meta.message_id` requests are ignored so capacity is not double-booked. |
| **Related Requirements** | LSP-01, LSP-05, LSP-06, LSP-07, LSP-09, PR-05, CT-05, CT-23, SYS-01 |
