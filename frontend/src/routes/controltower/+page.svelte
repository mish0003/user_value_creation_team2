<script lang="ts">
  import { onMount } from 'svelte';
  import { loadOrders, type OrderOverview } from '#lib/controltower/orders.ts';

  let orders = $state<OrderOverview[]>([]);
  let isLoading = $state(true);
  let unavailable = $state(false);
  let refreshing = $state(false);

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      const result = await loadOrders();
      orders = result.orders;
      unavailable = result.unavailable;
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
            <tr>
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
  .table-scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  caption { text-align: left; padding-bottom: 0.75rem; }
  th, td { text-align: left; padding: 0.5rem; border-bottom: 1px solid #ddd; }
  tbody th { white-space: nowrap; }
  .error, .exception { color: #b00020; }
  .exception { font-weight: 600; }
</style>
