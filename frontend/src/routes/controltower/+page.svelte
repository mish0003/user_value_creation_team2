<script lang="ts">
  import { onMount } from 'svelte';
  import { loadOrders, type OrderOverview } from '#lib/controltower/orders.ts';
  import {
    buildFailedDeliveryAlerts,
    formatReason,
    loadFailedDeliveryEvents,
    type ControlTowerEvent,
  } from '#lib/controltower/alerts.ts';

  let orders = $state<OrderOverview[]>([]);
  let dhlEvents = $state<ControlTowerEvent[]>([]);
  let isLoading = $state(true);
  let unavailable = $state(false);
  let refreshing = $state(false);

  let failedAlerts = $derived(buildFailedDeliveryAlerts(orders, dhlEvents));

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      const [orderResult, events] = await Promise.all([loadOrders(), loadFailedDeliveryEvents()]);
      orders = orderResult.orders;
      unavailable = orderResult.unavailable;
      dhlEvents = events;
    } finally {
      isLoading = false;
      refreshing = false;
    }
  }

  onMount(() => {
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 3000);
    return () => clearInterval(timer);
  });

  function label(value: string) {
    return value.replaceAll('_', ' ');
  }
</script>

<svelte:head><title>Control Tower — order overview</title></svelte:head>
<section>
  <header>
    <h1>Control Tower</h1>
    <button onclick={refresh} disabled={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh orders'}</button>
  </header>

  {#if failedAlerts.length > 0}
    <div class="alerts-box" role="alert">
      <h2>Failed delivery alerts ({failedAlerts.length})</h2>
      <ul>
        {#each failedAlerts as alert (alert.order_number)}
          <li>
            <strong>{alert.order_number}</strong> - Responsible: <strong>{alert.responsible_partner}</strong>
            {#if alert.shipment_id} ({alert.shipment_id}){/if}
            <br />
            Issue: {formatReason(alert.reason)} | Next action: {alert.next_action}
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  <h2>Order overview</h2>
  {#if isLoading}
    <p>Loading orders…</p>
  {:else if unavailable}
    <p role="alert" class="error">Order information is currently unavailable. Check the API connection and try Refresh orders.</p>
  {:else if orders.length === 0}
    <p>No orders received yet.</p>
  {:else}
    <div class="table-scroll">
      <table>
        <caption>Current order progress and responsible partners</caption>
        <thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Exceptions</th><th>Promised date</th><th>Last update</th><th>Partner</th></tr></thead>
        <tbody>
          {#each orders as order (order.order_number)}
            <tr class:failed-row={order.open_exceptions.includes('failed_delivery')}>
              <th scope="row">{order.order_number}</th>
              <td>{order.customer_type}</td>
              <td>{label(order.status)}</td>
              <td class:exception={order.open_exceptions.length > 0}>{order.open_exceptions.map(label).join(', ') || 'None'}</td>
              <td>{order.promised_delivery_date}</td>
              <td><time datetime={order.last_update_at}>{order.last_update_at}</time></td>
              <td>{order.responsible_partner ?? 'Unassigned'}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>

<style>
  header { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
  button { padding: 0.5rem 0.75rem; font: inherit; cursor: pointer; }
  button:disabled { cursor: wait; }
  .alerts-box {
    margin: 1rem 0;
    padding: 0.75rem 1rem;
    border: 1px solid #b00020;
    background: #fff5f5;
  }
  .alerts-box h2 { margin: 0 0 0.5rem; color: #b00020; font-size: 1.05rem; }
  .alerts-box ul { margin: 0; padding-left: 1.2rem; }
  .alerts-box li { margin-bottom: 0.4rem; }
  .failed-row { background: #fff5f5; }
  .table-scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  caption { text-align: left; padding-bottom: 0.75rem; }
  th, td { text-align: left; padding: 0.5rem; border-bottom: 1px solid #ddd; }
  tbody th { white-space: nowrap; }
  .error, .exception { color: #b00020; }
  .exception { font-weight: 600; }
</style>
