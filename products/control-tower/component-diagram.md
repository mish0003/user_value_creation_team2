# Whole project component diagram

The diagram shows a proposed future architecture for GIFTS-4-U, covering the web frontend, Control Tower, webshop, warehouse, HK supplier, PRINTZ and LSP services. Each service owns its database. The Control Tower combines partner updates into order projections, alerts, follow-up tasks and KPIs.

![Whole project component diagram showing the frontend, proposed gateway, six services and their owned databases](component-diagram.png)

[Edit the diagram in draw.io](component-diagram.drawio)

## Prototype integration

For the current prototype, services communicate directly over REST in Docker. The Control Tower receives partner events directly and requests partner snapshots through their service APIs. Each frontend calls its corresponding backend directly. The merged DHL component documentation describes Printing calling DHL, DHL sending events to the Control Tower and the tower querying DHL shipments. [DHL component documentation](https://github.com/mish0003/user_value_creation_team2/blob/bd492b0/products/Component_diagrams/component-diagram-dhl.md)

## Proposed gateway

The API gateway shown in this diagram is a proposed future architecture option requiring team agreement. Prototype implementation should follow the direct service endpoints agreed by the team. Gateway routing and message contracts would need a separate decision before implementing that option.
