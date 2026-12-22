# Weekly management reporting

US-CT-24, US-CT-29 and US-CT-30. GET /api/management/kpis?role=supervisor returns meta and data.weeks, missing_inputs, capacity and forecast_due_orders. Other roles receive 403. The UI reuses loadRole/saveRole and the shared role key from reorder settings. This is the same demo role boundary, not a new login system.

Each week starts Monday UTC. Delivery rate is the fraction of delivered orders delivered on/before their promise effective at delivery; an empty denominator is null. Cycle time is average hours from the first order_created to actual delivery. Print turnaround is average hours between sent_to_print and printed, grouped by the completion week. Stock shortage reports count event/SKU incidents; repeated message IDs are already deduplicated at ingestion. Charts/buttons expose the exact evidence rows, and orders link to GetOrderStatus. SKU-only reports have no invented order links.

Numeric printing/DHL capacity feeds are not supplied, so these automatic measurements remain null. The separate capacity planning view compares supervisor-entered limits with orders due by promised date; it is not a printing or transport schedule. No percentages or Over capacity labels are invented without capacity inputs.

Sprint 3 S3-31 removes return handling from the Control Tower scope. Weekly reports and their evidence no longer contain `return_rate`; the UI has no return metric and the API no longer reports a missing return-case source. Existing stored event envelopes are retained as audit evidence.
