# Use Case Specification: Receive Replenishment Order (Hong Kong Supplier)

How the Hong Kong Supplier service handles a replenishment order from the Warehouse.

| Field | Details |
| :--- | :--- |
| **Use Case Name** | Receive Replenishment Order |
| **Actor(s)** | Warehouse service (primary) |
| **Summary Description** | The Warehouse sends a replenishment order for one SKU when its stock is below the re-order point. Hong Kong checks the order, works out the planned dispatch date with the lead time, saves the order with status `received` and answers with an acknowledgement. |
| **Priority** | Must Have |
| **Status** | Medium level of details |
| **Pre-Condition** | 1. The Warehouse has a replenishment order with `replenishment_id`, `sku` and `requested_quantity`. <br> 2. The Hong Kong service and its SQLite database are running. |
| **Post-Condition(s)** | 1. The order is saved in `replenishment_orders` with status `received` and a `planned_dispatch_date`. <br> 2. The order is in the supplier employee's list. <br> 3. The Warehouse receives HTTP `201` with the `planned_dispatch_date` (HK-02). <br> 4. On error: nothing is saved and `400 VALIDATION_ERROR` is returned. |
| **Basic Path** | 1. The Warehouse sends `POST /api/replenishment-orders` with `meta.message_type = "replenishment_order"` and `replenishment_id`, `sku` and `requested_quantity` in `data` (HK-01). <br> 2. Hong Kong checks the required fields: `replenishment_id`, `sku`, and a `requested_quantity` that is a whole number above 0. <br> 3. Hong Kong checks that this `replenishment_id` is not saved yet. <br> 4. Hong Kong reads `lead_time_days` from `settings` and sets `planned_dispatch_date` = today + lead time (HK-05). <br> 5. Hong Kong saves the order with status `received`. <br> 6. Hong Kong returns HTTP `201` with `replenishment_id`, `status: "received"` and `planned_dispatch_date` in the `meta`/`data` envelope (HK-02). |
| **Alternative Path** | **A1. Same order sent twice:** at step 3 the `replenishment_id` is already saved, for example because the Warehouse tried again after a timeout. Hong Kong saves nothing new and returns the acknowledgement of the saved order. |
| **Exception Path** | **E1. Missing or invalid fields:** at step 2 a required field is missing or wrong. Hong Kong saves nothing and returns `400 VALIDATION_ERROR` listing the bad fields. |
| **Business Rules** | **BR1:** A replenishment order has one SKU, as in the Warehouse database. <br> **BR2:** `planned_dispatch_date` = date received + `lead_time_days` (default 21 days = 3 weeks, HK-05). <br> **BR3:** `replenishment_id` is the Warehouse's ID and stays unchanged. Hong Kong keeps it as a plain reference, without a foreign key to another service. <br> **BR4:** Hong Kong does not plan production (HK-07). <br> **BR5:** All requests and responses use the `meta` / `data` JSON format with `snake_case` field names and a new `meta.message_id` (CT-23). |
| **Non-Functional Requirements** | **NF1:** Hong Kong runs as a separate microservice with a Svelte frontend, a Node.js backend and its own SQLite database (SYS-01). <br> **NF2:** No authentication is used on the Hong Kong service or between services in the prototype. |
| **Related Requirements** | HK-01, HK-02, HK-05, HK-07, WH-06, CT-23, SYS-01 |
