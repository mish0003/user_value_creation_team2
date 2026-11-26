<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { onMount } from 'svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  let refreshing = $state(false);

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try { await invalidateAll(); }
    finally { refreshing = false; }
  }

  onMount(() => {
    const timer = setInterval(() => { void refresh(); }, 3000);
    return () => clearInterval(timer);
  });

  function label(value: string) {
    return value.replaceAll('_', ' ');
  }
</script>

<svelte:head><title>Control Tower · GIFTS-4-U</title></svelte:head>
<main>
  <header>
    <div><p class="company">GIFTS-4-U</p><h1>Control Tower</h1></div>
    <button onclick={refresh} disabled={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh orders'}</button>
  </header>
  <h2>Order overview</h2>
  {#if data.unavailable}
    <div role="alert" class="notice">Order information is currently unavailable. Check the API connection and try Refresh orders.</div>
  {:else if data.orders.length === 0}
    <p class="notice">No orders received yet.</p>
  {:else}
    <div class="table-scroll">
      <table>
        <caption class="sr-only">Current order progress and responsible partners</caption>
        <thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Exceptions</th><th>Promised date</th><th>Last update</th><th>Partner</th></tr></thead>
        <tbody>
          {#each data.orders as order (order.order_number)}
            <tr>
              <th scope="row">{order.order_number}</th>
              <td>{order.customer_type}</td>
              <td class="status">{label(order.status)}</td>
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
</main>

<style>
  :global(body) { margin: 0; background: #f4f6f8; color: #182a36; font-family: Inter, Arial, sans-serif; }
  main { max-width: 1440px; margin: 0 auto; padding: 40px 28px; }
  header { display: flex; justify-content: space-between; align-items: center; gap: 24px; }
  h1 { margin: 6px 0 32px; font-size: 36px; }
  h2 { font-size: 20px; }
  .company { margin: 0; font-weight: 700; letter-spacing: 0.08em; }
  button { padding: 12px 18px; border: 1px solid #24516c; border-radius: 6px; background: #24516c; color: white; font: inherit; cursor: pointer; }
  button:focus-visible { outline: 3px solid #b46600; outline-offset: 3px; }
  button:disabled { opacity: 0.65; cursor: wait; }
  .notice { padding: 24px; border: 1px solid #c7d0d7; background: white; border-radius: 8px; }
  .table-scroll { overflow-x: auto; background: white; border: 1px solid #c7d0d7; border-radius: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { padding: 16px; text-align: left; border-bottom: 1px solid #dce2e7; }
  thead { background: #e8eef2; }
  tbody th { white-space: nowrap; }
  .status { text-transform: capitalize; }
  .exception { color: #9f2a16; font-weight: 600; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip: rect(0, 0, 0, 0); }
  @media (max-width: 600px) { main { padding: 24px 16px; } header { align-items: flex-start; } h1 { font-size: 28px; } }
</style>
