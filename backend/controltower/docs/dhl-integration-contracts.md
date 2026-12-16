# DHL integration

US-CT-22, US-CT-27 and US-CT-28. Aligned to Mees PR #238. Capacity messages below use the usual meta envelope with source dhl and version 1.

```json
{"meta":{"message_id":"fcd32628-9a7a-4af7-bf23-689f60a874c2","message_type":"capacity_shortage","source":"dhl","sent_at":"2026-12-04T18:00:00Z","version":1},"data":{"capacity_date":"2026-12-06","affected_order_numbers":["ORD-2026-000123"],"affected_shipment_ids":["SHP-000312"],"reason":"No drivers"}}
```
The end message has type capacity_shortage_ended and the same capacity_date, affected_order_numbers and affected_shipment_ids. Different shortage dates are independent. Events open/close carrier_capacity_shortage; alerts display the remaining active dates. Late messages cannot reopen a newer ended shortage.

POST /api/orders/{order_number}/refresh-dhl requests DHL GET /api/shipments?order_number=... and, when actual delivery/failure evidence is required, GET /api/shipments/{shipment_id} from PR #238. It records an existing validated DHL event with a stable snapshot ID, then returns the normal GetOrderStatus response. This is a pull verification, not a manual status edit. DHL_URL ends with /api; Docker uses http://dhl:3005/api. Missing evidence, unknown statuses and multiple shipments are explicit errors rather than invented whole-order outcomes. Timeouts leave the last known state unchanged.

DHL PR #238 also emits shipment_unknown with data {order_number, shipment_id, reason: "package_lost"}. The tower preserves the last confirmed lifecycle stage and opens a separate shipment_unknown exception; the next in_transit or delivered closes it.
