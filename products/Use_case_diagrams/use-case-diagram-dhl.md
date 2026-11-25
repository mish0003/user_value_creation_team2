# Use Case Diagram - DHL

Actors and use cases for the DHL microservice (Svelte UI + Node.js API).

```mermaid
flowchart LR
    OP(["DHL Operator"])
    PR(["Printing Service"])

    subgraph DHL["<<system>> DHL Service"]
        direction TB
        UC1(["Create Transport Booking"])
        UC2(["Validate Booking Fields"])
        UC3(["View Shipment List"])
        UC4(["Update Shipment Status"])
        UC5(["Report Failed Delivery"])
        UC6(["Report Capacity Shortage"])
        UC7(["Report Transport Damage"])
        UC8(["Check Shipment Status"])
        UC9(["Send Event to Control Tower"])
    end

    CT(["Control Tower"])

    PR --- UC1
    OP --- UC3
    OP --- UC4
    OP --- UC5
    OP --- UC6
    OP --- UC7
    UC8 --- CT
    UC9 --- CT

    UC1 -.->|"<<include>>"| UC2
    UC4 -.->|"<<include>>"| UC9
    UC5 -.->|"<<include>>"| UC9
    UC6 -.->|"<<include>>"| UC9
    UC7 -.->|"<<include>>"| UC9
```

## Use cases

| Use case | Actor(s) | Description |
| :--- | :--- | :--- |
| Create Transport Booking | Printing Service | Books a shipment via `POST /api/bookings` and returns `shipment_id` (LSP-01). |
| Validate Booking Fields | System | Checks `order_number`, `product_type`, `size`, `weight_kg`, and addresses. |
| View Shipment List | DHL Operator | Lists shipments with current status and ETA (LSP-02). |
| Update Shipment Status | DHL Operator | Sets status to `picked_up`, `in_transit`, or `delivered` (LSP-02, LSP-03). |
| Report Failed Delivery | DHL Operator | Triggers `delivery_failed` with reason (`incorrect_address` / `customer_not_home`) and next attempt date (LSP-04). |
| Report Capacity Shortage | DHL Operator | Reports a capacity shortage for a date, listing affected shipments (LSP-05). |
| Report Transport Damage | DHL Operator | Reports transport damage for a shipment (LSP-08, Could). |
| Check Shipment Status | Control Tower | Pulls shipment status and ETA via `GET /api/shipments` (LSP-07). |
| Send Event to Control Tower | System | Pushes status and problem events to `POST /api/events` on the Control Tower (LSP-03, CT-23). |
