# Control Tower contract alignment

Reviewed 26 November 2026. This page reconciles the original future design with the supplied Sprint 1 contracts and newer repository structure. It records evidence and unresolved decisions without changing the API agreement.

## Reference copy

[API contracts v1.1](references/contracts-v1.1.md) is an unchanged copy of the file Mikolaj received through Discord and supplied for review. Its original filename was `contracts.md`. This copy makes the reference available to reviewers; it does not declare it the latest team agreement or replace a canonical contract maintained elsewhere.

## Prototype baseline from contracts v1.1

| Area | Contract baseline |
| --- | --- |
| Order creation | Webshop reserves stock first, then stores the order and sends `order_created`. The tower creates its projection with status `received_reserved`. |
| Insufficient stock | Warehouse returns `409 INSUFFICIENT_STOCK`. Webshop shows available quantity, sends `rejected_demand` and stores nothing. The event has no `order_number`; the tower records a feed entry. |
| Progress | `received_reserved` → `sent_to_print` → `printed_ready` → `in_transit` → `delivered`. Printing started and pickup events are feed updates rather than extra lifecycle statuses. |
| Exceptions | `print_breakdown` and `failed_delivery` remain separate from lifecycle status. Rejected-demand shortage alerts are planned after the prototype. |
| Dashboard | `GET /api/orders` exposes `order_number`, `customer_type`, `status`, `open_exceptions`, `promised_delivery_date`, `last_update_at` and `responsible_partner`. |
| Events and detail | Partners push to `POST /api/events`. The contract also defines `GET /api/events` and `GET /api/orders/{order_number}`. These are requirements, not a claim of completed implementation. |
| Message rules | REST JSON, snake_case, shared order number and the contract's metadata envelope. |

## Future design retained for review

The use-case diagram covers the broader desired situation. Its stock-shortage Word specification remains a future proposal. An accepted 100-unit order with only 60 available and a split of 60 now / 40 later is outside the supplied prototype flow. Accept/Defer semantics, approval authority, task APIs and split execution still require agreement. Prototype implementation must not derive those behaviors from this proposal.

## Questions for the team

1. Is the current `dev` shared frontend and gateway the agreed replacement for v1.1's separate frontends and no-gateway setup? Where should the canonical updated contracts live?
2. Should partner-to-partner calls and events sent to the tower remain direct calls as v1.1 specifies, or use the gateway too?
3. Can the accepted B2B shortage and split scenario remain in this design PR as a future proposal, or should the assessed use-case specification instead cover a prototype scenario such as inspecting a failed delivery? If the future scenario remains, who approves a split and what APIs execute it?

Until these are answered, the component diagram reflects observed frontend routing, the prototype behavior table follows the supplied contract, and future workflow proposals remain explicitly unapproved.
