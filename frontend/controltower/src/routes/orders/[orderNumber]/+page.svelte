<script lang="ts">
  import DeliveryIndicator from '#lib/controltower/DeliveryIndicator.svelte';
  import { formatTimestamp } from '#lib/controltower/time.ts';
  import {emailLink,phoneLink} from '#lib/controltower/contactLinks.ts';
  import { page } from '$app/state';
  import { loadOrderDetail, type OrderDetail } from '#lib/controltower/orderDetail.ts';
  import ReservationStatus from '#lib/controltower/ReservationStatus.svelte';
  import PrintJobStatus from '#lib/controltower/PrintJobStatus.svelte';
  import {api} from '#lib/api.js';
  import { DASHBOARD_REFRESH_MS } from '#lib/controltower/liveRefresh.ts';
  let verification = $state('');
  let verifying = $state(false);
  async function verifyDhl(){verifying=true;try{await api(`/controltower/api/orders/${encodeURIComponent(page.params.orderNumber??'')}/refresh-dhl`,{method:'POST'});verification='DHL status retrieved successfully';reload++;}catch(e){verification=e instanceof Error?e.message:'DHL is unavailable';}finally{verifying=false;}}
  let order = $state<OrderDetail | null>(null);
  let loading = $state(true);
  let unavailable = $state(false);
  let notFound = $state(false);
  let refreshing = $state(false);
  let reload = $state(0);
  $effect(() => {
    const number = page.params.orderNumber ?? '';
    void reload;
    let active = true;
    let inFlight = false;
    order = null;
    loading = true;
    async function refresh() {
      if (inFlight) return;
      inFlight = true;
      refreshing = true;
      try {
        const result = await loadOrderDetail(number);
        if (active) { order = result.order; unavailable = result.unavailable; notFound = result.notFound; loading = false; }
      } finally { inFlight = false; if (active) refreshing = false; }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), DASHBOARD_REFRESH_MS);
    return () => { active = false; clearInterval(timer); };
  });
  function label(value: string) { return value.replaceAll('_', ' '); }
</script>
<svelte:head><title>Control Tower order details</title></svelte:head>
<section>
  <a href="/">← Back to open orders</a>
  <header><h1>Order {page.params.orderNumber}</h1><button onclick={() => reload++} disabled={refreshing}>Refresh details</button></header>
  <button onclick={verifyDhl} disabled={verifying}>{verifying?'Checking DHL…':'Verify shipment with DHL'}</button>
  {#if verification}<p role="status">{verification}</p>{/if}
  {#if loading}<p>Loading order…</p>
  {:else if notFound}<p role="alert">Order not found.</p>
  {:else if unavailable}<p role="alert">Order details are unavailable. Please try again.</p>
  {:else if order}
    <dl>
      <dt>Status</dt><dd>{label(order.status)}</dd>
      <dt>Promised delivery date</dt><dd>{order.promised_delivery_date}</dd>
      <dt>Customer type</dt><dd>{order.customer_type}</dd>
      <dt>Next update from</dt><dd>{order.responsible_partner ?? 'None - delivery complete'}</dd>
      <dt>Last update</dt><dd><time datetime={order.last_update_at}>{formatTimestamp(order.last_update_at)}</time></dd>
      <dt>Delivery outcome</dt><dd><DeliveryIndicator {order} events={[]} /></dd>
      <dt>Actual delivery</dt><dd>{formatTimestamp(order.delivered_at)}</dd>
      <dt>Delivery ETA</dt><dd>{formatTimestamp(order.eta)}</dd>
    </dl>
    <section aria-labelledby="contact-heading">
      <h2 id="contact-heading">Customer contact</h2>
      {#if order.contact}
        <p>{order.contact.name}</p>
        <p>{#if emailLink(order.contact.email)}<a href={emailLink(order.contact.email)} aria-label={`Email ${order.contact.name}`}><span aria-hidden="true">✉</span> {order.contact.email}</a>{:else}{order.contact.email}{/if}</p>
        <p>{#if phoneLink(order.contact.phone)}<a href={phoneLink(order.contact.phone)} aria-label={`Call ${order.contact.name}`}><span aria-hidden="true">☎</span> {order.contact.phone}</a>{:else}{order.contact.phone}{/if}</p>
      {:else}<p>Customer contact details were not supplied with this order.</p>{/if}
    </section>
    <h2>Open exceptions</h2>
    {#if order.open_exceptions.length}<ul>{#each order.open_exceptions as exception, i (i)}<li>{label(exception)}</li>{/each}</ul>{:else}<p>No open exceptions.</p>{/if}
    <h2>Last partner event</h2>
    {#if order.last_event}<p>{label(order.last_event.message_type)} from {order.last_event.source} at <time datetime={order.last_event.sent_at}>{formatTimestamp(order.last_event.sent_at)}</time></p>{:else}<p>No partner event recorded for this order.</p>{/if}
    <ReservationStatus orderNumber={page.params.orderNumber ?? ''} />
    <PrintJobStatus orderNumber={page.params.orderNumber ?? ''} />
  {/if}
</section>
<style>
  header { display:flex; justify-content:space-between; align-items:center; gap:1rem; }
  button { padding:0.5rem 0.75rem; font:inherit; }
  dl { display:grid; grid-template-columns:max-content 1fr; gap:0.75rem 1.5rem; }
  dt { font-weight:600; } dd { margin:0; overflow-wrap:anywhere; }
  [role="alert"] { color:#b00020; }
  @media (max-width:600px) { dl { grid-template-columns:1fr; gap:0.4rem; } dd { margin-bottom:0.75rem; } }
</style>
