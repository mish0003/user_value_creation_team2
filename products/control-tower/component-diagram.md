# Whole project component diagram

The diagram describes the target application structure supported by `dev` on 26 November 2026: one shared SvelteKit frontend, an API gateway and six partner services, each with its own database. It describes architecture and responsibilities; it does not claim every business endpoint is implemented.

![Shared frontend and gateway connected to six partner services and their owned databases](component-diagram.png)

[Edit the diagram in draw.io](component-diagram.drawio)

## Current repository structure

The shared frontend runs on port 5173 and calls the gateway on port 3000. The gateway forwards `/<service>/...` and removes that prefix. For example, `/controltower/api/orders` reaches the tower at `/api/orders`, port 3006. The remaining backend ports are webshop 3001, warehouse 3002, Hong Kong 3003, printing 3004 and DHL 3005.

Sources at the reviewed `dev` revision: [shared frontend](https://github.com/mish0003/user_value_creation_team2/blob/5724bf2ed649891c3a20bf230c2ba2031cc168a2/frontend/README.md) and [actual gateway routes](https://github.com/mish0003/user_value_creation_team2/blob/5724bf2ed649891c3a20bf230c2ba2031cc168a2/backend/api-gateway/src/routes/services.ts).

## Contractual service interactions

The [supplied API contracts v1.1](references/contracts-v1.1.md), sections 4–8, define the following business interactions. The diagram's connectors show frontend routing and database access; this table records service dependencies separately.

| Caller | Receiver | Interaction |
| --- | --- | --- |
| Webshop | Warehouse | Products, availability and stock reservation |
| Webshop | Printing | Print job per accepted order line |
| Warehouse | Printing | Blanks ready notification |
| Warehouse | Hong Kong | Purchase order |
| Printing | DHL | Shipment booking |
| All five partners | Control Tower | Events through `POST /api/events` |
| Webshop | Control Tower | Customer order status |
| Control Tower | Partners | Status verification by identifier when an operator requests it |

The supplied contract specifies direct service calls and separate frontends, while the current repository uses a shared frontend and gateway. Frontend routing above follows the repository. Whether internal partner calls must also use the gateway remains an open team decision; this diagram does not prescribe that routing.

## Control Tower scope

Contracts v1.1 assigns the tower order projections, event history and open exceptions. Shortage tasks, split proposals, Accept/Defer actions and KPIs are future proposals requiring further agreement. See [contract alignment and open decisions](contract-alignment.md).
