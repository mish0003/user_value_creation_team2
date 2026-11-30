# US-CT-01 order intake

The merged event receiver already implements order creation. The dedicated `orderIntake.integration.test.ts` regression suite verifies the full HTTP → validation → transaction → SQLite → overview/feed path for issue #68. It covers B2C and B2B, multiple lines, delivery address, required/promised dates, optional personalisation fields preserved in the original envelope, retries and invalid payloads. The tower retains supplied personalisation references; the webshop remains responsible for providing them. Rejected demand is never presented as an accepted order.
