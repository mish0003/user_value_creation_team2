# US-CT-17 open order overview

`GET /api/orders` lists all non-delivered orders across partner systems, newest update first with the order number as a stable tie-breaker. Delivered orders remain stored and available for history; they leave the operational open-order list. `responsible_partner` follows the merged event projection: warehouse after reservation, printing after handover to print, DHL after printing and during transport, and none after delivery. It identifies the partner expected to send the next update, not the last event sender.
