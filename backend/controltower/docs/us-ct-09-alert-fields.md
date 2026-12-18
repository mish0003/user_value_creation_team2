# US-CT-09 complete alert information

The dashboard renders one alert for every open exception, each with its affected order, issue, urgency, responsible party and type-specific suggested next action. It covers stock, customs, printing, carrier capacity, failed delivery, missed updates and late delivery; unfamiliar exception types retain visible fallback information. This presentation does not generate new exception events or replace the separately assigned alert-generation stories.

Urgency follows the stakeholder guidance supplied by Mikolaj: on-time delivery is Low, 1–2 calendar days late is Medium, and more than 2 days late is High. For an undelivered order the reference is the later of today and the latest DHL in_transit ETA. Completed orders use the actual delivered_at date when available. All calculations use UTC calendar dates, without inventing a working-day calendar. The two-day boundary is a named constant in frontend/src/lib/controltower/orderAlerts.ts. Missing or invalid dates show Urgency not set. Late-alert generation and the >20% lead-time rule remain US-CT-20, independently of this display urgency.

Sprint 3 S3-31 removes the return follow-up alert. Stored legacy return exceptions are omitted from current order responses and task candidates; unrelated exceptions keep their existing handling.
