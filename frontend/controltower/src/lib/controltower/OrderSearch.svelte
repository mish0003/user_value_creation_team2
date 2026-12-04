<script lang="ts">
  import { goto } from '$app/navigation';
  import { findOrders, isFullOrderNumber, orderToOpen } from './orderSearch';
  import type { OrderOverview } from './orders';

  // US-CT-31: find the status of any order within 30 seconds
  let { orders }: { orders: OrderOverview[] } = $props();

  let query = $state('');
  let matches = $derived(findOrders(orders, query));

  function label(value: string) {
    return value.replaceAll('_', ' ');
  }

  // Enter opens the order when it is clear which one is meant
  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter') return;
    const orderNumber = orderToOpen(orders, query);
    if (orderNumber) void goto(`/orders/${encodeURIComponent(orderNumber)}`);
  }
</script>

<search class="order-search">
  <label for="order-search">Find an order</label>
  <input
    id="order-search"
    type="search"
    bind:value={query}
    {onkeydown}
    placeholder="Order number, e.g. ORD-2026-000101 or 101"
    autocomplete="off"
    aria-describedby="order-search-results"
  />
  <div id="order-search-results" aria-live="polite">
    {#if query.trim() !== ''}
      {#if matches.length === 0}
        {#if isFullOrderNumber(query)}
          <p>{query.trim().toUpperCase()} is not in the open orders. Press Enter to look it up (e.g. a delivered order).</p>
        {:else}
          <p>No open order matches "{query.trim()}". Type the full order number and press Enter to look up a delivered order.</p>
        {/if}
      {:else}
        <ul>
          {#each matches as order (order.order_number)}
            <li>
              <a href={`/orders/${encodeURIComponent(order.order_number)}`}>{order.order_number}</a>
              <span class="status">{label(order.status)}</span>
              {#if order.open_exceptions.length > 0}
                <span class="exception">{order.open_exceptions.map(label).join(', ')}</span>
              {/if}
              <span class="partner">Next update from: {order.responsible_partner ?? 'none, delivery complete'}</span>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </div>
</search>

<style>
  .order-search { display: block; margin: 1rem 0; padding: 0.75rem 1rem; border: 1px solid #ddd; }
  label { display: block; font-weight: 600; margin-bottom: 0.35rem; }
  input { width: 100%; max-width: 28rem; padding: 0.5rem; font: inherit; }
  ul { list-style: none; margin: 0.5rem 0 0; padding: 0; }
  li { display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; padding: 0.4rem 0; border-bottom: 1px solid #eee; }
  a { font-weight: 600; }
  .status { font-weight: 600; text-transform: capitalize; }
  .exception { color: #b00020; font-weight: 600; }
  .partner { color: #555; }
  p { margin: 0.5rem 0 0; }
</style>
