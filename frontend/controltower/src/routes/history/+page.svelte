<script lang="ts">
  import DeliveryIndicator from '#lib/controltower/DeliveryIndicator.svelte';
  import { onMount } from 'svelte';
  import { loadOrderHistory, type OrderOverview } from '#lib/controltower/orders.ts';
  let orders = $state<OrderOverview[]>([]), query = $state(''), offset = $state(0);
  let loading = $state(true), error = $state(''), hasMore = $state(false);
  function displayTime(value: string) {
    return new Date(value).toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', dateStyle: 'medium', timeStyle: 'short' });
  }
  async function refresh(nextOffset = 0) {
    loading = true; error = '';
    try { const result = await loadOrderHistory(query, nextOffset); orders = result.orders; hasMore = result.hasMore; offset = nextOffset; }
    catch { error = 'Completed orders are unavailable. Please try again.'; }
    finally { loading = false; }
  }
  onMount(() => { void refresh(); });
</script>
<svelte:head><title>Completed orders — Control Tower</title></svelte:head>
<section>
  <header><div><h1>Completed orders</h1><p>Delivered orders stay here. Open any order to see its details.</p></div><a href="/">Back to dashboard</a></header>
  <form onsubmit={event => { event.preventDefault(); void refresh(); }}>
    <label for="history-search">Order number or last digits</label>
    <input id="history-search" type="search" bind:value={query} maxlength="40" placeholder="e.g. 000123" />
    <button disabled={loading}>Search history</button>
  </form>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if loading}<p role="status">Loading completed orders…</p>
  {:else if !error}
    {#if !orders.length}<p>No completed orders match this search.</p>
    {:else}
      <div class="table-scroll"><table>
        <caption>Delivered orders, most recently updated first. Times shown in Europe/Amsterdam.</caption>
        <thead><tr><th>Order</th><th>Customer</th><th>Delivery outcome</th><th>Promised date</th><th>Last update</th></tr></thead>
        <tbody>{#each orders as order (order.order_number)}<tr>
          <th scope="row"><a href={`/orders/${encodeURIComponent(order.order_number)}`}>{order.order_number}</a></th>
          <td>{order.customer_type}</td><td><DeliveryIndicator {order} events={[]} /></td><td>{order.promised_delivery_date}</td>
          <td><time datetime={order.last_update_at}>{displayTime(order.last_update_at)}</time></td>
        </tr>{/each}</tbody>
      </table></div>
    {/if}
  {/if}
  <nav aria-label="Completed order pages">
    <button disabled={loading || offset === 0} onclick={() => refresh(Math.max(0, offset - 50))}>Previous</button>
    <span>Page {Math.floor(offset / 50) + 1}</span>
    <button disabled={loading || !hasMore || !!error} onclick={() => refresh(offset + 50)}>Next</button>
  </nav>
</section>
<style>
 header{display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap}
 form{display:flex;align-items:center;gap:.75rem;flex-wrap:wrap;margin:1.5rem 0}
 input,button{font:inherit;padding:.6rem} .table-scroll{overflow:auto} table{width:100%;border-collapse:collapse}
 caption{text-align:left;margin-bottom:.75rem} th,td{text-align:left;padding:.75rem;border-bottom:1px solid #ddd}
 nav{display:flex;align-items:center;gap:1rem;margin-top:1rem} [role=alert]{color:#b00020}
</style>
