# Use case specification: Mark printed / ready to ship

Nov 25, 2026 · Zana

## Overview

The PRINTZ operator marks a print job as printed, so the order can be shipped to the customer.

| Item | Description |
| --- | --- |
| Use case | Mark printed / ready to ship |
| Primary actor | PRINTZ operator |
| Secondary actors | DHL, Control Tower |
| Goal | Mark a finished print job as printed, book the shipment at DHL and tell the Control Tower that the order is ready to ship. |
| Includes | Book shipment at DHL, Send event to Control Tower |

## Preconditions

The operator can only mark a job as printed when printing has started.

- The print job exists in the print job list.
- The print job has the status `started`.
- The print job has a delivery address, a product type and a size.

## Main flow

When the printed product is correct and the last print job of an order is printed, the shipment is booked and the Control Tower is told, in eight steps.

1. The operator opens the print job list.
2. The operator opens a print job with the status `started`.
3. The system shows the details of the print job: order number, product type, size, quantity, photo and text.
4. The operator checks that the printed product matches the print job: the right photo, the right text and the right quantity.
5. The operator clicks "Printed / ready to ship".
6. The system sets the status of the print job to `printed` and checks that all print jobs of the same `order_number` are `printed`.
7. The system books a shipment at DHL (`POST /bookings`) with the order number, product type, size, weight and the delivery address. DHL answers with a `shipment_id`.
8. The system sends the event `printed` to the Control Tower, with the `order_number` and the `print_job_ids` of the order.

## Alternative flow 4a: the printed product is wrong

If at step 4 the product does not match the print job (for example the wrong photo or a print error), the job is not marked as printed.

1. The operator does not click "Printed / ready to ship".
2. The print job keeps the status `started`.
3. The operator prints the product again. The use case continues at step 4.

## Alternative flow 6a: other jobs of the order are not printed yet

If at step 6 the order still has jobs that are not printed, the shipment waits.

1. The system shows that the print job is printed and that the order still has other jobs.
2. The use case ends. The shipment is booked when the last job of the order is marked as printed.

## Alternative flow 7a: the DHL booking fails

If at step 7 DHL answers with an error or cannot be reached, the order is not sent to the Control Tower yet.

1. The system shows that the DHL booking failed and why (for example a missing field).
2. The print job keeps the status `printed`.
3. The operator can try the booking again later. The use case continues at step 7.

## Postconditions

After the use case, the print job is printed, and the order is ready to ship when all its jobs are done.

- Success: all print jobs of the order have the status `printed`, DHL has a booking with a `shipment_id`, and the Control Tower shows the order as `printed_ready`.
- Product wrong (4a): the print job keeps the status `started` and is printed again.
- Order not complete (6a): the print job has the status `printed`, but no booking is made yet.
- Booking failed (7a): the print job has the status `printed`, no `printed` event is sent, and the operator sees the error.

## Business rules

Six rules decide when a job can be marked as printed and what is sent.

| Rule | Description | Status |
| --- | --- | --- |
| BR1 | Only a print job with the status `started` can be marked as printed. | From contracts.md |
| BR2 | One shipment is booked per order, when all print jobs of that order are printed. | To be confirmed with the team |
| BR3 | The weight for DHL is a fixed value per product type (for example, mug = 0.8 kg). | Agreed in review of PR #17 |
| BR4 | The `printed` event is only sent after the DHL booking succeeded, so "ready to ship" really means a shipment is booked. | To be confirmed with the team |
| BR5 | Every message uses the `meta` / `data` format from contracts.md, with a new `message_id`. | From contracts.md |
| BR6 | A print job is only marked as printed after the operator has checked the printed product against the print job, so no customer gets someone else's photo. | To be confirmed with the client |
