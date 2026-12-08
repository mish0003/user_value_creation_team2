# Task workflow contracts

US-CT-02, US-CT-10 and US-CT-21. Existing rejected_demand and low_stock events provide virtual task candidates; decisions persist in SQLite. No accepted order or split shipment is invented for rejected demand. A later goods receipt for the SKU resolves its stock task. Repeated message IDs retain the same task key. Priority is urgency first, then B2B before B2C.

GET /api/tasks returns meta and data.tasks. Each task contains task_id (message UUID plus SKU), reference, customer_type, urgency, issue, next_action, responsible_party, state, assignee, review_at, reason and revision. Deferred candidates are hidden until their review time; then they return as open.

POST /api/tasks/{task_id}/decision example:
```json
{"action":"accept","operator":"Mikolaj","revision":0}
```
Deferral example:
```json
{"action":"defer","operator":"Mikolaj","revision":0,"review_at":"2026-12-06T10:00:00Z","reason":"Awaiting supplier confirmation"}
```
Responses have the usual meta/data envelope. Missing name, invalid dates or absent deferral reason return 400, resolved/absent tasks 404, stale revisions or another operator's accepted task 409. This uses explicit demo operator identity because the team dropped Control Tower login. Accepting a task records follow-up responsibility and sends no automatic purchase order.
