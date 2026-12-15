<script lang="ts">
  import { formatTimestamp } from '#lib/controltower/time.ts';
  import { onMount } from 'svelte';
  // US-CT-25: partner events appear within 5 seconds, without reloading the page
  import { DASHBOARD_REFRESH_MS } from '#lib/controltower/liveRefresh.ts';
  // US-CT-05: one alert per Hong Kong shipment held in customs
  import { buildCustomsAlerts } from '#lib/controltower/customsHolds.ts';
  import { buildTimingAlerts } from '#lib/controltower/deliveryTiming.ts';
  import DeliveryIndicator from '#lib/controltower/DeliveryIndicator.svelte';
  import { loadOrders, type OrderOverview } from '#lib/controltower/orders.ts';
  import {
    formatEventDetails,
    getEventReference,
    getEventOrderNumbers,
    loadEvents,
    type ControlTowerEvent,
  } from '#lib/controltower/alerts.ts';

  import { buildOrderAlerts } from '#lib/controltower/orderAlerts.ts';
  import { buildStockAlerts } from '#lib/controltower/stockAlerts.ts';
  // US-CT-08: alert when a partner misses the next status update of an order
  import { buildMissedUpdateAlerts } from '#lib/controltower/missedUpdates.ts';
  import OrderSearch from '#lib/controltower/OrderSearch.svelte';

  import TaskList from '#lib/controltower/TaskList.svelte';
  import { comparePriority } from '#lib/controltower/priority.ts';
  import { ALL_PARTNERS, filterEventsByPartner, partnerLabel, partnerOptions } from '#lib/controltower/feedFilter.ts';

  let checkedAt = $state(new Date());
  let orders = $state<OrderOverview[]>([]);
  let events = $state<ControlTowerEvent[]>([]);
  let isLoading = $state(true);
  let unavailable = $state(false);
  let refreshing = $state(false);

  let alerts = $derived([...buildOrderAlerts(orders, events, checkedAt), ...buildTimingAlerts(orders, events, checkedAt), ...buildMissedUpdateAlerts(orders, checkedAt)]);
  // US-CT-03: low-stock alerts per SKU, from the warehouse's low_stock and goods_received events
  let stockAlerts = $derived(buildStockAlerts(events));
  // US-CT-07: the activity log shows the messages of one partner, or of all partners
  let feedPartner = $state(ALL_PARTNERS);
  let shownEvents = $derived(filterEventsByPartner(events, feedPartner));

  let sortedAlerts = $derived([
    ...stockAlerts.map(a => ({...a,reference:a.sku,customer_type:null})),
    ...buildCustomsAlerts(events, checkedAt),
    ...alerts.map(a => ({...a,reference:a.order_number,customer_type:orders.find(o=>o.order_number===a.order_number)?.customer_type??null}))
  ].sort(comparePriority));

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      const [orderResult, eventList] = await Promise.all([loadOrders(), loadEvents()]);
      orders = orderResult.orders;
      unavailable = orderResult.unavailable;
      events = eventList;
      checkedAt = new Date();
    } finally {
      isLoading = false;
      refreshing = false;
    }
  }

  onMount(() => {
    void refresh();
    const timer = setInterval(() => { void refresh(); }, DASHBOARD_REFRESH_MS);
    return () => clearInterval(timer);
  });

  function label(value: string) {
    return value.replaceAll('_', ' ');
  }
</script>

<svelte:head><title>Control Tower — order overview</title></svelte:head>
<section class="dashboard">
  <header>
    <div><p class="eyebrow">Operations workspace</p><h1>Control Tower</h1><p class="page-description">Orders, exceptions and partner updates in one place.</p></div>
    <button onclick={refresh} disabled={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh orders'}</button>
  </header>
  <div class="overview-stats" aria-label="Current overview">
    <div><span>Open orders</span><strong>{isLoading || unavailable ? '—' : orders.length}</strong><small>Across all partners</small></div>
    <div><span>Open alerts</span><strong>{isLoading || unavailable ? '—' : sortedAlerts.length}</strong><small>Exceptions needing attention</small></div>
    <div><span>High urgency</span><strong>{isLoading || unavailable ? '—' : sortedAlerts.filter(alert => alert.urgency === 'High').length}</strong><small>Prioritise these follow-ups</small></div>
  </div>
  <div class="search-panel"><OrderSearch {orders} /></div>

  {#if sortedAlerts.length > 0}
    <div class="alerts-box" aria-labelledby="alert-heading">
      <h2 id="alert-heading">Open alerts ({sortedAlerts.length})</h2>
      <ul>
        {#each sortedAlerts as alert, i (`${alert.reference}:${i}`)}
          <li><strong class="alert-reference">{alert.reference}</strong><dl><dt>Issue</dt><dd>{alert.issue}</dd><dt>Urgency</dt><dd><span class="urgency" class:high={alert.urgency === 'High'}>{alert.urgency}</span></dd><dt>Responsible party</dt><dd>{alert.responsible_party}</dd><dt>Suggested next action</dt><dd>{alert.next_action}</dd></dl></li>
        {/each}
      </ul>
    </div>
  {/if}

  <TaskList />

  <h2>Open orders</h2>
  <p>Delivered orders move to <a href="/history">Completed orders</a>.</p>
  {#if isLoading}
    <p>Loading orders…</p>
  {:else if unavailable}
    <p role="alert" class="error">Order information is currently unavailable. Check the API connection and try Refresh orders.</p>
  {:else if orders.length === 0}
    <p>No open orders. Delivered orders are available in the history.</p>
  {:else}
    <div class="table-scroll">
      <table>
        <caption>Current order progress and responsible partners</caption>
        <thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Exceptions</th><th>Promised date</th><th>Last update</th><th>Partner</th></tr></thead>
        <tbody>
          {#each orders as order (order.order_number)}
            <tr class:failed-row={order.open_exceptions.includes('failed_delivery')}>
              <th scope="row"><a href={`/orders/${encodeURIComponent(order.order_number)}`}>{order.order_number}</a></th>
              <td><span class="customer-tag">{order.customer_type}</span></td>
              <td><span class="order-status">{label(order.status)}</span> <DeliveryIndicator {order} {events} now={checkedAt} /></td>
              <td class:exception={order.open_exceptions.length > 0}>{order.open_exceptions.map(label).join(', ') || 'None'}</td>
              <td>{order.promised_delivery_date}</td>
              <td><time datetime={order.last_update_at}>{formatTimestamp(order.last_update_at)}</time></td>
              <td>{order.responsible_partner ?? 'Unassigned'}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}

  <h2>Activity log</h2>
  <p>Times shown in Europe/Amsterdam.</p>
  {#if events.length === 0}
    <p>No events received yet.</p>
  {:else}
    <label class="feed-filter">
      Partner
      <select bind:value={feedPartner}>
        {#each partnerOptions(events) as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </select>
    </label>
    {#if shownEvents.length === 0}
      <p>No messages from {partnerLabel(feedPartner)} yet.</p>
    {:else}
    <div class="table-scroll">
      <table>
        <caption>Incoming events from {feedPartner === ALL_PARTNERS ? 'all partners' : partnerLabel(feedPartner)} (newest first)</caption>
        <thead><tr><th>Time</th><th>Source</th><th>Event</th><th>Order / PO</th><th>Details</th></tr></thead>
        <tbody>
          {#each shownEvents as ev, i (ev.meta.message_id ?? i)}
            <tr>
              <td><time datetime={ev.meta.sent_at}>{formatTimestamp(ev.meta.sent_at)}</time></td>
              <td>{partnerLabel(ev.meta.source)}</td>
              <td>{label(ev.meta.message_type)}</td>
              <td>
                <!-- US-CT-33: a message about an order links to that order; other messages show their own reference -->
                {#each getEventOrderNumbers(ev) as orderNumber, index (orderNumber)}
                  {#if index > 0}, {/if}<a href={`/orders/${encodeURIComponent(orderNumber)}`}>{orderNumber}</a>
                {:else}
                  {getEventReference(ev)}
                {/each}
              </td>
              <td>{formatEventDetails(ev)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {/if}
  {/if}
</section>

<style>
  header { flex-wrap:wrap; display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
  button { padding: 0.5rem 0.75rem; font: inherit; cursor: pointer; }
  button:disabled { cursor: wait; }
  /* US-CT-07: partner filter above the activity log */
  .feed-filter { display: inline-flex; align-items: center; gap: 0.5rem; margin-bottom: 0.5rem; }
  .feed-filter select { padding: 0.25rem 0.5rem; font: inherit; }
  .alerts-box {
    margin: 1rem 0;
    padding: 0.75rem 1rem;
    border: 1px solid #b00020;
    background: #fff5f5;
  }
  .alerts-box h2 { margin: 0 0 0.5rem; color: #b00020; font-size: 1.05rem; }
  .alerts-box ul { margin: 0; padding-left: 1.2rem; }
  .alerts-box li { margin-bottom: 0.4rem; }
  .alerts-box dl { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 0.75rem; }
  .alerts-box dt { font-weight: 600; }
  .alerts-box dd { margin: 0; }
  @media (max-width:600px) { .alerts-box dl { grid-template-columns:1fr; } }
  .failed-row { background: #fff5f5; }
  .table-scroll { overflow-x: auto; margin-bottom: 1.5rem; }
  table { width: 100%; border-collapse: collapse; }
  caption { text-align: left; padding-bottom: 0.75rem; }
  th, td { text-align: left; padding: 0.5rem; border-bottom: 1px solid #ddd; }
  tbody th { white-space: nowrap; }
  .error, .exception { color: #b00020; }
  .exception { font-weight: 600; }
</style>