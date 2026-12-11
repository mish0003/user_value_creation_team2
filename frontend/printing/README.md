# Printing frontend (PRINTZ)

The page for the print operator: the print queue, one page per print job, and a job ticket to print. Built with SvelteKit and Svelte 5. All data comes from the printing API (`backend/printing`) through the API gateway.

## Quick start

```bash
cp .env.example .env    # VITE_GATEWAY_URL, default http://localhost:3000
npm ci
npm run dev             # http://localhost:5174
```

The printing API and the API gateway must run too. The easiest way is `docker compose up --build -d` in the root folder.

## Pages

| Path | Page | What the operator does there |
| --- | --- | --- |
| `/` | Print queue | Sees all print jobs as one card per order, with tabs (To print, Printing, Waiting for blanks, Done today), a "Next up" card with one big button, and a red banner during a machine breakdown. Starts and finishes jobs, reports a breakdown or a repair, and opens a job by typing or scanning its print number. The queue reloads itself every 15 seconds. |
| `/print-jobs/{id}` | Print job | Sees the photo (Fit or 100%, with a quality badge), the text and the order details. Starts the job, or ticks the checklist and presses "Printed / ready to ship". |
| `/print-jobs/{id}/ticket` | Job ticket | Prints an A6 ticket with a QR code of the print number. The ticket goes with the product to the packing table; a hand scanner types the number into the search box of the queue. |

## Design

- **Colours and sizes** are CSS variables in `src/app.css`. Normal work is calm grey and white; colour is only used for problems (red for a breakdown, amber for a reprint) and green for done.
- **A status is always an icon plus a text** (`StatusBadge.svelte`), never only a colour, so it also works for colour-blind people and on a black-and-white print.
- The top bar (`TopBar.svelte`) shows the live numbers: to print, printing, printed today and problems.

## Code structure

```text
src/
├── app.css                       # Colours, font, buttons and cards for every page
├── lib/
│   ├── api.js                    # Calls the API gateway
│   └── printing/
│       ├── printJobs.ts          # The queue: load jobs, the buttons, tabs, grouping per order, search
│       ├── printJobDetail.ts     # The job page: load one job, the photo, checklist, photo quality
│       ├── statusBadge.ts        # Which icon, colour and text a status gets
│       ├── ticket.ts             # The QR code for the ticket
│       ├── StatusBadge.svelte    # The badge itself
│       └── TopBar.svelte         # The dark bar at the top with the live numbers
└── routes/
    ├── +layout.svelte            # Loads app.css, the only <main>
    ├── +page.svelte              # Print queue
    └── print-jobs/[id]/
        ├── +page.svelte          # Print job
        └── ticket/+page.svelte   # Job ticket
```

The pages only show things and react to clicks. The rules (which button a job gets, what a tab shows, ...) are small functions in the `.ts` files, so they can be tested without a browser.

## Scripts

```bash
npm run dev      # Start with hot reload on port 5174
npm run build    # Build for production
npm run check    # Type check the Svelte and TypeScript files
npm test         # Unit tests with Vitest (the *.test.ts files next to the code)
```

## Libraries

Besides SvelteKit, only `qrcode` (MIT) is used, to draw the QR code on the job ticket.
