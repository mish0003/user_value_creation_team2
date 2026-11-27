# Component Diagram - DHL

Internal structure of the DHL microservice (Svelte + Node.js + SQLite) and how it connects to Printing and the Control Tower. In the prototype, services call each other directly over REST in Docker (no API gateway or auth).

```mermaid
flowchart LR
    subgraph Callers["Callers"]
        UI["DHL Frontend\nSvelte (:5175)"]
        PR["Printing Service\n(printing:3004)"]
    end

    subgraph BE["DHL Backend - Node.js (dhl:3005/api)"]
        direction TB
        API["REST API\n/bookings, /shipments"]
        Logic["Shipment & Capacity\nService"]
        Events["Event Sender"]
    end

    subgraph Right["Storage & Control Tower"]
        direction TB
        DB[("SQLite DB\nshipments\nshipment_logs\ndaily_capacity")]
        CT["Control Tower\n(controltower:3006)"]
    end

    UI -->|"REST / JSON"| API
    PR -->|"POST /api/bookings"| API
    CT -->|"GET /api/shipments"| API

    API --> Logic
    Logic --> DB
    Logic --> Events
    Events -->|"POST /api/events"| CT
```

## Components

| Component | What it does |
| :--- | :--- |
| DHL Frontend (Svelte) | Shipment list with buttons for `picked_up`, `in_transit`, `delivered`, `delivery_failed`, capacity shortage, and transport damage. |
| REST API (Node.js) | Exposes `POST /api/bookings` and `GET /api/shipments` (plus frontend routes) in the `meta`/`data` JSON format. |
| Shipment & Capacity Service | Validates bookings, generates `shipment_id`, updates shipment status, tracks `daily_capacity`, and logs events. |
| Event Sender | Pushes `picked_up`, `in_transit`, `delivered`, and `delivery_failed` events to `http://controltower:3006/api/events`. |
| SQLite DB | Local database for DHL (`shipments`, `shipment_logs`, `daily_capacity`). |
