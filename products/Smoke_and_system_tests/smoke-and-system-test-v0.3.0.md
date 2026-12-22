# Smoke test and system test: release v0.3.0 (S3-21)

## Goal

Before we release v0.3.0, we check on **one laptop** with `docker compose up` that:

- the whole system starts and every part answers (**smoke test**, CIN Release 1.4), and
- the full order flow and every demo problem work from start to end (**system test**, CIN Release 2.4).

The release only goes out when every test in this checklist has the result **Pass**. A **Fail** gets a GitHub issue; after the fix, the test is run again.

## Test run

| | |
|---|---|
| **Version** | v0.3.0 (commit: `4b4298b`) |
| **Date** | 21 December 2026 (second run, see *Earlier runs* below) |
| **Tester(s)** | Zana (with an automated browser script) |
| **Laptop / OS** | Zana's laptop, Windows 11 Pro |
| **Docker Desktop version** | 4.94.0 (engine 29.8.2) |

## Setup

1. Check out the release commit on `dev` and pull.
2. Start Docker Desktop.
3. In the root of the repo run: `docker compose down -v` (fresh databases), then `docker compose up -d --build`.
4. Wait about one minute, until every container has started.

Every service starts with its demo data (seed). Use a fresh start for each full test run.

**Do not restart the DHL container during the test run.** DHL loads its demo data again when it starts, so the shipments of your test orders are gone. Only P14 stops DHL, so do P14 as the **last** test.

Where to look in the control tower dashboard:

- **Current problems**: the alerts, highest urgency first
- **Open orders**, **Tasks** and **Activity log**: three buttons below the problems. Rejected demand shows under *Tasks*, not under *Current problems*
- **Completed orders**: the link in the *Open orders* view

| App | Frontend | Backend |
|---|---|---|
| Web shop | http://localhost:5171 (or http://webshop.localhost) | http://localhost:3001 |
| Warehouse | http://localhost:5172 (or http://warehouse.localhost) | http://localhost:3002 |
| Hong Kong supplier | http://localhost:5173 (or http://hongkong.localhost) | http://localhost:3003 |
| Print shop (PRINTZ) | http://localhost:5174 (or http://printing.localhost) | http://localhost:3004 |
| DHL | http://localhost:5175 (or http://dhl.localhost) | http://localhost:3005 |
| Control tower | http://localhost:5176 (or http://controltower.localhost) | http://localhost:3006 |
| API gateway | (no page) | http://localhost:3000 |

---

## Part 1: Smoke test (about 5 minutes)

The smoke test answers one question: *does the new version start and does every part answer?* If one of these fails, stop: the system test makes no sense yet.

| # | Test | How | Expected result | Result | Notes |
|---|---|---|---|---|---|
| S1 | All containers run | `docker compose ps` | 14 containers with status **Up**: 6 backends, 6 frontends, `api-gateway` and `proxy`. None is restarting | Pass | |
| S2 | Every backend is healthy | Open `/health` on ports 3001 to 3006 | Each answers **200** | Pass | |
| S3 | The gateway is healthy | Open http://localhost:3000/health | **200**, and it lists the 6 services | Pass | |
| S4 | The gateway forwards to every service | Open `http://localhost:3000/<service>/health` for webshop, warehouse, hongkong, printing, dhl and controltower | Each answers **200** | Pass | |
| S5 | Every frontend loads | Open ports 5171 to 5176 | Each page loads without an error message | Pass | |
| S6 | Every frontend gets data from its backend | Look at each start page | Web shop: products with stock. Warehouse: orders and stock. Hong Kong: purchase orders. Printing: print queue. DHL: shipments. Control tower: open orders and alerts | Pass | |
| S7 | The proxy names work | Open http://controltower.localhost and http://printing.localhost | Same pages as on the port numbers | Pass | |
| S8 | The unit tests pass in the pipeline | On GitHub, open **Actions**, choose **CI** and open the newest run on `dev`. It must be the release commit | The run is green for all services | Pass | CI run 50795302102 |

---

## Part 2: System test

The system test follows the order through all partners, like a real customer and real staff. After each step, check the **control tower** (dashboard and the order page; press **Refresh** if needed), because every step must be visible there.

Write down the order numbers you create; you need them in the next tests.

### 2.1 The full order flow (happy flow)

| # | Test | Steps | Expected result | Result | Notes |
|---|---|---|---|---|---|
| F1 | Customer places an order | Web shop: log in as `fiona@example.com` (password `gifts4u-demo`), add a mug and a T-shirt to the order, upload a photo for the mug and write a text for the T-shirt. Press **Continue to delivery**, fill in the details, press **Review order**, then **Confirm order** | Confirmation with an order number `ORD-…`. Control tower: the order is in the open orders with status *Received Reserved* | Pass | ORD-2026-000104 |
| F2 | Stock is reserved | Warehouse: open the Orders tab | The order is in *Orders to pick*. Stock tab: the reserved quantity went up | Pass | |
| F3 | Print jobs arrive | Printing: open the print queue | Right after F1: one print job per order line, with status *Waiting for blanks* | Pass | |
| F4 | Warehouse sends the blanks to print | Warehouse: press **Sent to print** for the order and confirm | The order moves to *Finished in the warehouse*. DHL: a new shipment on the leg *Warehouse > Printing*. Control tower: status *Sent to print* | Pass | SHP-000305 |
| F5 | Blanks are delivered to the print shop | DHL: press **Delivered** on the *Warehouse > Printing* shipment | Printing: the jobs of the order become *Ready to print*. Control tower: status stays *Sent to print* (this leg does not go to the customer) | Pass | |
| F6 | Photo and text are correct | Printing: open each print job | The mug shows the uploaded photo; the T-shirt shows the text | Pass | |
| F7 | Printing starts | Printing: press **Start printing** on each job | Status *Started*. Control tower: a *print started* event per job in the activity log (the order status stays *Sent to print*) | Pass | |
| F8 | Printed / ready to ship | Printing: press **Printed / ready to ship** on each job and tick the 4-point check | After the last job: one DHL shipment on the leg *Printing > Customer* for the whole order. Control tower: status *Printed Ready*, and only **one** *printed* event | Pass | SHP-000306 |
| F9 | DHL delivers the order | DHL: press **Picked up**, then **In transit**, then **Delivered** on the *Printing > Customer* shipment | Control tower: the status follows each step; after *Delivered* the order is in **Completed orders** | Pass | |
| F10 | One order, one history | Control tower: open the order page, then press **Activity log** on the dashboard | The order page shows the last partner event. The activity log shows every event of F1 to F9 for this order, in the right order | Pass | |
| F11 | Customer contact | Control tower: open the order page of the order | Under *Customer contact*: the name, email address and phone number of the customer. The email address and phone number are links | Pass | New in the second run (#348) |

### 2.2 The demo problems

Scenario A (Christmas rush) and scenario B (problems in the chain) from the client, plus the customs problem that was added in Sprint 3.

| # | Problem | Steps | Expected result | Result | Notes |
|---|---|---|---|---|---|
| P1 | Low stock | Web shop: order **16 × stuffed animal (white, M)**: 25 in stock, re-order point 10. (The T-shirt is already below its re-order point in the demo data, but the warehouse only reports a SKU after an order, a goods receipt or a stock correction.) | Warehouse: the SKU shows *Below reorder point*. Control tower: a **low stock** alert under *Current problems* and a reorder task under *Tasks* | Pass | ORD-2026-000106 |
| P2 | Reorder at Hong Kong and goods receipt | Warehouse, Stock tab: press **Order** on the stuffed animal from P1, then **Send to Hong Kong**. Hong Kong: press **Dispatch** on the new purchase order. DHL: deliver the *HK > Warehouse* shipment. Warehouse: book the new purchase order in on the **Goods receipt** tab | The new purchase order shows in Hong Kong and under *Goods receipt* in the warehouse. DHL has a *HK > Warehouse* shipment. Control tower: *po dispatched* in the activity log; after the goods receipt the low-stock alert from P1 **closes** | Pass | PO-2026-000047 |
| P3 | Out of stock (rejected demand) | The web shop does not let a customer continue with more than the stock, so the stock must drop while the customer is ordering. Web shop, as `fiona@example.com`: add **20 × stuffed animal (brown, S)** (30 in stock), press **Continue to delivery** and fill in the details. Warehouse, Stock tab: press **Correct** on SKU01SB, enter **15** and press **Save correction**. Web shop: press **Review order** | The customer sees *We only have 15 of Stuffed animal S, Brown*. Control tower: a **rejected demand** task under *Tasks* | Pass | |
| P4 | B2B priority | After P3, log in as the business customer `orders@zeelandevents.example` (password `gifts4u-demo`). The stuffed animals of P3 are still in the order: change the quantity to **15**. Then do the same steps as in P3, but correct the stock to **12** | Control tower, *Tasks*: both rejected-demand tasks have the same urgency, and the **B2B** task is above the B2C task | Pass | |
| P5 | Customs hold | Hong Kong: dispatch PO-2026-000045, open it, place it **on customs hold**; later **release** it | Control tower, *Current problems*: an open alert *Shipment held in customs*, which closes after the release | Pass | |
| P6 | Print machine breakdown | Use a job of an order from this test run (the control tower does not know the demo print jobs). Printing: tick the job, set the expected repair time, press **Report machine breakdown** | Printing: red breakdown banner. Control tower: a **print breakdown** exception on the order | Pass | ORD-2026-000106 |
| P16 | Partner flow. **Do this test before P7** | Control tower, *Supply chain*: look at **Printing** while the machine is broken, then press **Printing** | Printing is red and shows the number of open problems. After the click, *Current problems* only shows the problems of Printing | Pass | New in the second run (#350). ORD-2026-000106 |
| P7 | Machine repaired | Printing: tick the same job, press **Machine repaired** | The job goes back to its old status. Control tower: the breakdown exception closes | Pass | ORD-2026-000106 |
| P8 | DHL capacity shortage | DHL: open **Capacity shortages**, choose a date and the affected shipments, press **Report capacity shortage**. Later fill in the new ETA and press **Confirm new ETA & end shortage** | Control tower: a **capacity shortage** alert for each affected order, which closes after the shortage has ended | Pass | ORD-2026-000105 |
| P9 | Failed delivery | DHL: on a *Printing > Customer* shipment choose **Report problem > Failed delivery: Not home** and pick the next attempt date | Control tower: a **failed delivery** alert; the promised date moves to the next attempt when that is later | Pass | ORD-2026-000105. Promised date 28-12 became 30-12 |
| P10 | Package lost | DHL: on another *Printing > Customer* shipment choose **Report problem > Unknown status (package lost)** | Control tower: a **shipment unknown** exception on the order | Pass | ORD-2026-000107 |
| P11 | No update in time | Control tower: look at demo order ORD-2026-000123 | An alert *No status update from Warehouse for … hours*, urgency High, with the responsible partner and a next action | Pass | |
| P12 | Projected delay vs. delivered late | Control tower: look at an order that will be late, and at one that was delivered late | Two different labels: *Projected delay* and *Delivered late* | Pass | *Projected delay*: ORD-2026-000105. *Delivered late*: ORD-2026-000107, with a delivery date in the future at DHL |
| P13 | A partner is down for a moment (outbox) | Get a job to *Started* first. Then `docker compose stop controltower`. Printing: press **Printed / ready to ship**. Then `docker compose start controltower` and wait 30 seconds | Printing works while the control tower is down and says it will tell the control tower automatically. After the restart the order becomes *Printed Ready* and the *printed* event is there **once** (outbox retry) | Pass | ORD-2026-000106 |
| P15 | Stuck in customs, reported by DHL | DHL: on the *HK > Warehouse* shipment SHP-000301 choose **Report problem > Stuck in customs**. Check the control tower, then press **In transit** on the same shipment | DHL: step 3 of the progress bar is red and says *Stuck in customs*. Control tower, *Current problems*: an alert *Shipment stuck in customs*, which closes after *In transit* | Pass | |
| P14 | DHL is down for a moment. **Do this test last** | Get the last job of an order to *Started* first. Then `docker compose stop dhl`. Printing: press **Printed / ready to ship**. Then `docker compose start dhl` and wait 30 seconds | While DHL is down: the job is *Printed*, the page shows a warning and *Waiting for DHL booking*, and the control tower still says *Sent to print*. After the restart: **one** *Printing > Customer* shipment for the order, and the control tower shows *Printed Ready* with **one** *printed* event | Pass | ORD-2026-000108 |

---

## Result

| | |
|---|---|
| **Smoke test** | 8 of 8 Pass |
| **System test** | 27 of 27 Pass |
| **Issues found** | No blockers. One small point: for a capacity shortage and a lost package, *Current problems* says High, but *Tasks* says Low (seen in the first run; this code has not changed since) |
| **Release v0.3.0 approved** | Yes or No, with name and date |

Screenshots of the important steps are saved in `products/Smoke_and_system_tests/evidence-v0.3.0/`. The file name starts with the number of the test.

The script clicked the buttons in a real browser, like a user does. Only the date fields were filled in directly.

---

## Earlier runs

| Date | Commit | Result |
|---|---|---|
| 20 December 2026 | `5f99c88` | 33 of 33 Pass (without F11 and P16) |
| 17 December 2026 | `c245d60` | Dry run, see below |

After the first run, four pull requests with code were merged: #346, #347, #348 and #350. That is why all tests were done again on 21 December. The screenshots are from the second run.

## Dry run, 17 December 2026

A first run on `dev` (commit `c245d60`) to find problems before the code freeze on 19 December. The steps were done with the same API calls the buttons make; the real runs on 20 and 21 December are done by clicking through the apps.

| Part | Result |
|---|---|
| Smoke test S1 to S8 | 8 of 8 Pass |
| Order flow F1 to F10 | 10 of 10 Pass |
| Demo problems P1 to P11, P13 | 12 of 12 Pass |
| P12 | Not tested: *projected delay* and *delivered late* are in #305, not on `dev` yet |

**Changed on `dev` after this dry run**, so these steps were updated on 18 December: the control tower dashboard (#299, #311), the DHL page (#323) and the warehouse *Order* button (#319, P2). P14 is new. P1 to P4, P8 and P14 were run again on 18 December on `dev` (commit `eecfce9`) together with #321, with the same API calls the buttons make: 6 of 6 Pass.

**Updated on 19 December** for the new web shop (#336): the steps of F1, P3 and P4. P3, P4 and the order buttons of F1 were tried by clicking on `dev` (commit `5f17b75`): all Pass. P15 is new (#337) and was tried by clicking on `dev` (commit `3bc5522`): Pass.

Findings for the team (no blockers):

- The warehouse does not hear when Hong Kong dispatches a purchase order or when DHL delivers it: the purchase order stays *SENT_TO_SUPPLIER* until the goods receipt is done by hand. The goods receipt itself works.
- The demo data of the services does not match: printing and the warehouse have demo orders (for example ORD-2026-000101 and ORD-2026-000102) that the control tower does not know. Problems on those orders never show in the control tower, so use orders from the test run for the demo problems.
