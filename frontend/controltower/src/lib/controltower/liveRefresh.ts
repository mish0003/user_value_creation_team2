// US-CT-25: a partner event must be visible on the dashboard within 5 seconds, without reloading the page.
// Partners push their events to the control tower straight away (contracts.md, section 7), and the dashboard
// asks the control tower for its orders, events and tasks every 3 seconds. So an event that arrives just after
// a refresh is on screen at the next one, at most 3 seconds later, which leaves 2 seconds for the request itself.
export const EVENT_VISIBLE_WITHIN_MS = 5000;
export const DASHBOARD_REFRESH_MS = 3000;
