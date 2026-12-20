# CT-16 and CT-34 capacity planning

Planning inputs belong to the Control Tower. They do not change partner APIs or overwrite DHL booking slots. A supervisor enters daily limits in **orders/day**, with their name and the date. There are no seeded or inferred limits. Missing input is null/Not supplied; zero explicitly means zero capacity.

Forecast demand is the count of open orders by promised delivery date, matching the existing management view. It is a planning proxy, not a production or transport schedule. Multi-line quantities and all DHL transport legs are not represented as machine units or slots. The team should confirm the planning basis in this PR before adopting it.

GET `/api/management/capacity?role=supervisor&from=YYYY-MM-DD&to=YYYY-MM-DD` accepts 1–31 days and returns source `supervisor_plan`, unit `orders_per_day`, forecast basis and daily comparisons. `over_capacity` is true only when forecast orders are strictly greater than a supplied limit; missing limits yield null.

PUT `/api/management/capacity/{printing|dhl}/{date}?role=supervisor` accepts `{ "planned_orders": 25, "updated_by": "Operator name" }`. DELETE removes an entry. Inputs are validated and saved in SQLite. Role selection follows the existing demo-role convention, not a login/authentication mechanism.

Automatic partner capacity feeds remain unavailable until their owners provide contracts. Return handling and the return-rate metric were removed from the Control Tower scope in Sprint 3 (S3-31).
