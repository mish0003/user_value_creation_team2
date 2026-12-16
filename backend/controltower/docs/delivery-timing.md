# Delivery timing

US-CT-18 and US-CT-20. Health labels always accompany green, amber and red. A passed promise is Overdue; a future promise with forecast delay or an open exception is At risk. This requires no manual lifecycle edit.

The strict >20% alert uses the original order_created timestamp, current promise and the later of today and latest DHL ETA. Lead-time days match the webshop: UTC Monday–Friday, no public holidays. Five promised working days gives no alert at six and an alert at seven. Urgency remains the separate stakeholder rule based on calendar days late. Missing creation evidence produces no invented threshold. These presentation alerts are recalculated on dashboard refresh; they do not rewrite partner event history.

## Sprint 3: projected delay and actual delivery

The open list, completed-order list and detail response include additive `eta` and `delivered_at` fields (null if not recorded). These come from persisted DHL events correlated to the exact order. Only `print_to_customer`, or legacy events without a leg, describe customer delivery. Earlier DHL legs remain visible in the activity feed but do not determine the delivery outcome.

The UI labels an undelivered order with an ETA beyond its promise **Projected delay**. A passed promise without a late ETA is **Overdue - awaiting delivery**. Completed orders are **Delivered late** or **Delivered on time**, based on actual delivery and the promised calendar date in Europe/Amsterdam. Without an actual timestamp the label is **Delivery time not supplied**; the last update and current time are not substituted for delivery evidence. The existing >20% working-day alert threshold is unchanged.

The weekly on-time delivery KPI applies the same final-customer-leg rule and Amsterdam promise-date comparison. Its weekly buckets remain Monday UTC, as labelled in the management report.
