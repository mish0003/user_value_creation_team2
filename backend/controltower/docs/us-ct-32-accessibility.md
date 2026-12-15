# US-CT-32 keyboard-only use and 4.5:1 contrast

An operator can do everything on the control tower pages with only a keyboard, and all text has a contrast of at least 4.5:1 with its background (WCAG 2.2, success criteria 1.4.3 Contrast, 2.1.1 Keyboard, 2.4.1 Bypass Blocks, 2.4.7 Focus Visible).

## What was checked (8 December 2026)

Pages: dashboard (`/`), order detail (`/orders/{order_number}`), reorder settings (`/reorder-settings`) and management KPIs (`/management`), with demo data that shows every alert type, a task, the delivery indicators and the activity log.

| Check | How | Result before | Result after |
|---|---|---|---|
| Text contrast ≥ 4.5:1 (3:1 for large text) | Script in the browser: colour of every text element against the background it is drawn on | All text passes; the placeholder of the order search is 4.6:1 | Unchanged, plus a unit test that keeps it that way |
| Every control has a name | Script: every link, button, input and select has a label, text or `aria-label` | All named | Unchanged |
| Everything reachable with Tab, in reading order | Pressing Tab through each page | Yes: menu, Refresh, search, task fields and buttons, order links, activity log links | Unchanged |
| Focus can be seen | Looking at the focused element while pressing Tab | Browser default: a thin 1px ring, hard to see on the pink alert box | 3px dark blue ring (`#174b9a`, more than 7.5:1 against white, the grey page and the alert box); white in the dark side menu (more than 15:1) |
| Skip the menu | — | Not possible: every page starts with the menu | First Tab stop *Skip to main content* jumps to the page content |
| The 3-second refresh does not steal focus | Focus an order link, a task button, the search field and an activity log link, then wait for two refreshes | Focus stays | Unchanged |
| No mouse-only actions | Code search for click handlers on non-interactive elements (`div`, `span`, `tr`, `td`, `li`) and `tabindex` | None | Unchanged |

## Changes

- `frontend/controltower/src/routes/+layout.svelte` and `src/app.css` (the new layout of PR #275 took these over): skip link and a clear focus ring for every focusable element (`:focus-visible`). `main` has `id="main-content"` and `tabindex="-1"` so the skip link can move focus to it. `app.css` also makes the focus ring white in the dark side menu, where the blue ring had only 1.9:1.
- `frontend/controltower/src/lib/controltower/contrast.ts`: the WCAG contrast formula, and a reader for the text colours in a stylesheet or `<style>` block.
- `frontend/controltower/src/lib/controltower/contrast.test.ts`: checks the text colour of every CSS rule in every control tower `.svelte` file and in `src/app.css` against its own background. Text without one is checked on white and on the grey page, and the side menu's text on the dark menu. A new colour below 4.5:1 makes the test fail and names the file, selector and background.
- `frontend/controltower/vite.config.js`: lets Vitest read `app.css` (it gives every `.css` file as an empty string by default).

## Limits

- The unit test only knows the background a rule sets itself; text inside a coloured box (such as the pink alert box) is checked against white and the grey page. The browser check above covers the colours as they are drawn.
- Charts are not part of this check; the management view shows its KPIs as text and buttons.
