<script lang="ts">
  import { onMount } from 'svelte';
  import { formatTimestamp } from '#lib/controltower/time.ts';
  import { formatPlanningDate } from '#lib/controltower/capacityPlanning.ts';
  import { DASHBOARD_REFRESH_MS } from '#lib/controltower/liveRefresh.ts';
  import { buildCustomsAlerts } from '#lib/controltower/customsHolds.ts';
  import { buildTimingAlerts } from '#lib/controltower/deliveryTiming.ts';
  import DeliveryIndicator from '#lib/controltower/DeliveryIndicator.svelte';
  import type { OrderOverview } from '#lib/controltower/orders.ts';
  import { formatEventDetails, getEventReference, getEventOrderNumbers, type ControlTowerEvent } from '#lib/controltower/alerts.ts';
  import { buildOrderAlerts } from '#lib/controltower/orderAlerts.ts';
  import { buildStockAlerts } from '#lib/controltower/stockAlerts.ts';
  import { buildMissedUpdateAlerts } from '#lib/controltower/missedUpdates.ts';
  import { loadDashboard, loadDashboardKpis, operationalSummary, supplyOverview, orderMatchesPartner, problemMatchesPartner } from '#lib/controltower/dashboard.ts';
  import { loadRole, saveRole, type Role } from '#lib/controltower/role.ts';
  import { formatMetric, type Report } from '#lib/controltower/management.ts';
  import OrderSearch from '#lib/controltower/OrderSearch.svelte';
  import TaskList from '#lib/controltower/TaskList.svelte';
  import { comparePriority } from '#lib/controltower/priority.ts';
  import { ALL_PARTNERS, filterEventsByPartner, partnerLabel, partnerOptions } from '#lib/controltower/feedFilter.ts';

  let checkedAt = $state(new Date());
  let orders = $state<OrderOverview[]>([]), events = $state<ControlTowerEvent[]>([]);
  let isLoading = $state(true), unavailable = $state(false), feedUnavailable = $state(false), refreshing = $state(false);
  let role = $state<Role>('operator'), report = $state<Report|null>(null), kpiUnavailable = $state(false), kpiRefreshing = $state(false);
  let kpiRevision = 0;
  let selectedPartner = $state('all'), view = $state('orders'), feedPartner = $state(ALL_PARTNERS);
  let taskSummary = $state<{count:number;unavailable:boolean}|null>(null);

  let sortedAlerts = $derived([
    ...buildStockAlerts(events).map(alert => ({...alert,reference:alert.sku,customer_type:null})),
    ...buildCustomsAlerts(events,checkedAt),
    ...[...buildOrderAlerts(orders,events,checkedAt),...buildTimingAlerts(orders,events,checkedAt),...buildMissedUpdateAlerts(orders,checkedAt)]
      .map(alert => ({...alert,reference:alert.order_number,customer_type:orders.find(order=>order.order_number===alert.order_number)?.customer_type??null})),
  ].sort(comparePriority));
  let stages = $derived(supplyOverview(orders,sortedAlerts));
  let summary = $derived(operationalSummary(orders,events,checkedAt));
  let shownProblems = $derived(sortedAlerts.filter(problem=>problemMatchesPartner(problem,selectedPartner)));
  let shownOrders = $derived(orders.filter(order=>orderMatchesPartner(order,selectedPartner)));
  let shownEvents = $derived(filterEventsByPartner(events,feedPartner));
  let latestWeek = $derived(report?.weeks[0]??null);
  let partial = $derived(unavailable || feedUnavailable);

  async function refreshKpis(force = false) {
    if (kpiRefreshing && !force) return;
    const revision = ++kpiRevision, selectedRole = role;
    kpiRefreshing = true;
    const result = await loadDashboardKpis(selectedRole);
    if (revision === kpiRevision && role === selectedRole) {
      report=result.report; kpiUnavailable=result.unavailable; kpiRefreshing=false;
    }
  }
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    void refreshKpis();
    try {
      const snapshot = await loadDashboard();
      unavailable = snapshot.orders.unavailable;
      feedUnavailable = snapshot.feed.unavailable;
      // Keep the last received records during an outage, with an explicit stale-data notice.
      if (!unavailable) orders = snapshot.orders.orders;
      if (!feedUnavailable) events = snapshot.feed.events;
      checkedAt = new Date();
    } finally { isLoading = false; refreshing = false; }
  }
  function updateTaskSummary(summary: {count:number;unavailable:boolean}) { taskSummary=summary; }
  function changeRole() { saveRole(role); report=null; kpiUnavailable=false; void refreshKpis(true); }
  function choosePartner(partner: string) { selectedPartner = selectedPartner===partner?'all':partner; }
  function label(value: string) { return value.replaceAll('_',' '); }
  onMount(() => {
    role=loadRole(); void refresh();
    const timer=setInterval(()=>void refresh(),DASHBOARD_REFRESH_MS);
    return ()=>clearInterval(timer);
  });
</script>

<svelte:head><title>Control Tower - Dashboard</title></svelte:head>
<section class="dashboard">
  <header class="dashboard-header">
    <h1>Control Tower</h1>
    <div class="dashboard-controls">
      <label>Role <select bind:value={role} onchange={changeRole}><option value="operator">Operator</option><option value="supervisor">Supervisor</option></select></label>
      <button onclick={refresh} disabled={refreshing}>{refreshing?'Refreshing…':'Refresh'}</button>
    </div>
  </header>
  {#if !isLoading && sortedAlerts[0]}
    <aside class="priority-problem" aria-label="Most urgent current problem">
      <strong>Priority: {sortedAlerts[0].urgency}</strong>
      <span>{sortedAlerts[0].reference}: {sortedAlerts[0].issue}</span>
      <button onclick={()=>view='tasks'}>Open tasks</button>
      {#if partial}<span>Based on the last available data.</span>{/if}
    </aside>
  {/if}
  {#if partial}<p role="alert">{unavailable?'Order overview is unavailable. ':''}{feedUnavailable?'Partner events are unavailable. ':''}Showing any previously received records. Counts requiring missing data are unavailable.</p>{/if}

  <dl class="dashboard-metrics" aria-label="Operational KPIs">
    <div><dt>Open orders</dt><dd>{isLoading||unavailable?'Not available':summary.open}</dd></div>
    <div><dt>Open problems</dt><dd>{isLoading||partial?'Not available':sortedAlerts.length}</dd></div>
    <div><dt>High urgency</dt><dd>{isLoading||partial?'Not available':sortedAlerts.filter(alert=>alert.urgency==='High').length}</dd></div>
    <div><dt>At risk</dt><dd>{isLoading||partial?'Not available':summary.atRisk}</dd></div>
    <div><dt>Overdue open orders</dt><dd>{isLoading||unavailable?'Not available':summary.overdue}</dd></div>
  </dl>

  {#if role==='supervisor'}
    <section class="weekly-summary" aria-labelledby="weekly-heading">
      <div class="section-heading"><h2 id="weekly-heading">Weekly KPIs</h2><a href="/management">All KPIs and source orders</a></div>
      {#if kpiUnavailable}<p role="alert">Weekly KPIs are unavailable. Try Refresh.</p>
      {:else if kpiRefreshing&&!report}<p role="status">Loading weekly KPIs…</p>
      {:else if latestWeek}
        <p>Week of {formatPlanningDate(latestWeek.week)} (UTC)</p>
        <dl class="dashboard-metrics weekly-metrics">
          <div><dt>On-time delivery</dt><dd>{formatMetric('on_time_delivery_rate',latestWeek.on_time_delivery_rate)}</dd></div>
          <div><dt>Average order cycle</dt><dd>{formatMetric('cycle_time_hours',latestWeek.cycle_time_hours)}</dd></div>
          <div><dt>Average print turnaround</dt><dd>{formatMetric('print_turnaround_hours',latestWeek.print_turnaround_hours)}</dd></div>
          <div><dt>Stock shortage reports</dt><dd>{formatMetric('stock_shortages',latestWeek.stock_shortages)}</dd></div>
        </dl>
      {:else}<p>No reportable deliveries or print events yet.</p>{/if}
    </section>
  {/if}

  <section class="supply-overview" aria-labelledby="supply-heading">
    <div class="section-heading"><h2 id="supply-heading">Supply chain</h2><button aria-pressed={selectedPartner==='all'} onclick={()=>selectedPartner='all'}>All partners</button></div>
    <div class="supply-routes">
      <p><strong>Customer orders:</strong> Web shop → Warehouse → DHL → Printing → DHL → Customer</p>
      <p><strong>Replenishment:</strong> Hong Kong supplier → DHL → Warehouse</p>
    </div>
    <div class="partner-overview">
      {#each stages as stage(stage.key)}
        <button class:selected={selectedPartner===stage.key} aria-pressed={selectedPartner===stage.key} onclick={()=>choosePartner(stage.key)}>
          <strong>{stage.label}</strong>
          <span>Awaiting update: {isLoading||unavailable?'Not available':stage.orders}</span>
          <span class:has-problems={stage.problems>0}>Problems: {isLoading||partial?'Not available':stage.problems}</span>
        </button>
      {/each}
    </div>
  </section>

  <section class="problem-overview" aria-labelledby="problem-heading">
    <div class="section-heading"><h2 id="problem-heading">Current problems{selectedPartner!=='all'?` - ${stages.find(stage=>stage.key===selectedPartner)?.label??selectedPartner}`:''}</h2><button onclick={()=>view='tasks'}>View tasks</button></div>
    {#if isLoading}<p role="status">Loading current problems…</p>
    {:else if !shownProblems.length}<p>{partial?'Problem information is incomplete.':'No current problems for this selection.'}</p>
    {:else}
      <div class="table-scroll compact-table"><table>
        <caption class="visually-hidden">Current problems, highest urgency first; equal urgency gives B2B priority</caption>
        <thead><tr><th>Reference</th><th>Issue</th><th>Urgency</th><th>Responsible party</th><th>Next action</th></tr></thead>
        <tbody>{#each shownProblems as problem,i(`${problem.reference}:${i}`)}<tr>
          <th scope="row">{#if /^ORD-\d{4}-\d{6}$/.test(problem.reference)}<a href={`/orders/${encodeURIComponent(problem.reference)}`}>{problem.reference}</a>{:else}{problem.reference}{/if}</th>
          <td>{problem.issue}</td><td>{problem.urgency}</td><td>{problem.responsible_party}</td><td>{problem.next_action}</td>
        </tr>{/each}</tbody>
      </table></div>
    {/if}
  </section>

  <nav class="dashboard-views" aria-label="Dashboard views">
    <button aria-pressed={view==='orders'} aria-controls="orders-view" onclick={()=>view='orders'}>Open orders</button>
    <button aria-pressed={view==='tasks'} aria-controls="tasks-view" onclick={()=>view='tasks'}>Tasks{taskSummary?(taskSummary.unavailable?' (unavailable)':` (${taskSummary.count})`):''}</button>
    <button aria-pressed={view==='activity'} aria-controls="activity-view" onclick={()=>view='activity'}>Activity log</button>
  </nav>

  <section id="orders-view" hidden={view!=='orders'} aria-labelledby="orders-heading">
    <div class="section-heading"><h2 id="orders-heading">Open orders ({isLoading||unavailable?'Not available':shownOrders.length})</h2><a href="/history">Completed orders</a></div>
    <OrderSearch {orders}/>
    {#if isLoading}<p role="status">Loading orders…</p>
    {:else if !shownOrders.length}<p>{unavailable?'Order information is unavailable.':'No open orders for this selection.'}</p>
    {:else}
      <div class="table-scroll compact-table"><table>
        <caption class="visually-hidden">Open orders and the partner expected to provide their next update</caption>
        <thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Delivery outlook</th><th>Exceptions</th><th>Promised date</th><th>Last update</th><th>Next update from</th></tr></thead>
        <tbody>{#each shownOrders as order(order.order_number)}<tr>
          <th scope="row"><a href={`/orders/${encodeURIComponent(order.order_number)}`}>{order.order_number}</a></th>
          <td>{order.customer_type}</td><td>{label(order.status)}</td><td><DeliveryIndicator {order} {events} now={checkedAt}/></td>
          <td>{order.open_exceptions.map(label).join(', ')||'None'}</td><td>{formatPlanningDate(order.promised_delivery_date)}</td>
          <td><time datetime={order.last_update_at}>{formatTimestamp(order.last_update_at)}</time></td><td>{order.responsible_partner?partnerLabel(order.responsible_partner):'Unassigned'}</td>
        </tr>{/each}</tbody>
      </table></div>
    {/if}
  </section>
  <section id="tasks-view" hidden={view!=='tasks'}>
    <TaskList onSummary={updateTaskSummary}/>
  </section>
  <section id="activity-view" hidden={view!=='activity'} aria-labelledby="activity-heading">
    <div class="section-heading"><h2 id="activity-heading">Activity log</h2><label>Partner <select bind:value={feedPartner}>{#each partnerOptions(events) as option(option.value)}<option value={option.value}>{option.label}</option>{/each}</select></label></div>
    {#if feedUnavailable}<p role="alert">The partner feed is unavailable. Previously received messages may be shown.</p>{/if}
    <p class="time-basis">Times shown in Europe/Amsterdam.</p>
    {#if isLoading}<p role="status">Loading activity…</p>
    {:else if !shownEvents.length}<p>{feedUnavailable?'Messages are unavailable.':`No messages from ${feedPartner===ALL_PARTNERS?'partners':partnerLabel(feedPartner)} yet.`}</p>
    {:else}
      <div class="table-scroll compact-table"><table>
        <caption class="visually-hidden">Partner events, latest received first</caption>
        <thead><tr><th>Time</th><th>Source</th><th>Event</th><th>Order / PO</th><th>Details</th></tr></thead>
        <tbody>{#each shownEvents as event,i(event.meta.message_id??i)}<tr>
          <td><time datetime={event.meta.sent_at}>{formatTimestamp(event.meta.sent_at)}</time></td><td>{partnerLabel(event.meta.source)}</td><td>{label(event.meta.message_type)}</td>
          <td>{#each getEventOrderNumbers(event) as number,index(number)}{#if index>0}, {/if}<a href={`/orders/${encodeURIComponent(number)}`}>{number}</a>{:else}{getEventReference(event)}{/each}</td>
          <td>{formatEventDetails(event)}</td>
        </tr>{/each}</tbody>
      </table></div>
    {/if}
  </section>
</section>
