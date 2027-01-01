# Control Tower use case diagram

The diagram describes the proposed future Control Tower and its interactions with the operations coordinator, management user and five partner systems. The coordinator monitors order progress, inspects alerts and handles exception tasks. Management views KPIs and trends, while partner systems exchange order and fulfilment information with the tower.

![Control Tower use case diagram showing coordinator and management goals and interactions with the webshop, warehouse, supplier, PRINTZ and LSP systems](use-case-diagram.png)

[Edit the diagram in draw.io](use-case-diagram.drawio)

The B2B stock-shortage scenario within **Handle exception task** is described in the [use case specification](b2b-stock-shortage-use-case.docx). This scenario is a future proposal awaiting team approval.

## Sprint 1 scope

The [supplied API contracts v1.1](references/contracts-v1.1.md) define a narrower prototype. Confirmed orders enter the tower after a successful reservation. When stock is insufficient, the webshop sends `rejected_demand` without an order number and stores nothing; the tower records it in the feed. The prototype does not establish the accepted-order shortage, split proposal or Accept/Defer task workflow in the Word specification.

Order monitoring, partner events and tracking status have prototype contracts. KPIs, shortage follow-up tasks and split decisions remain future proposals. The diagram continues to describe the broader desired situation rather than an implementation checklist. See [contract alignment and questions for review](contract-alignment.md).
