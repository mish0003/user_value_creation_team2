<script lang="ts">
 import {onMount} from 'svelte';
 import {loadRole,saveRole,type Role} from '#lib/controltower/role.ts';
 import {loadManagement,metricNames,formatMetric,formatEvidence,type Metric,type Report,type Evidence} from '#lib/controltower/management.ts';
 let role=$state<Role>('operator'),report=$state<Report|null>(null),error=$state(''),loading=$state(false);
 let selected=$state<{week:string;metric:Metric;rows:Evidence[]}|null>(null);
 const metrics=Object.keys(metricNames) as Metric[];
 async function refresh(){report=null;selected=null;error='';if(role!=='supervisor')return;loading=true;try{report=await loadManagement(role);}catch{error='Management data is unavailable. Try again.';}finally{loading=false;}}
 function changeRole(){saveRole(role);void refresh();}
 onMount(()=>{role=loadRole();void refresh();});
</script>
<svelte:head><title>Control Tower management</title></svelte:head>
<h1>Management KPIs</h1>
<label>Role <select bind:value={role} onchange={changeRole}><option value="operator">Operator</option><option value="supervisor">Supervisor</option></select></label>
{#if role!=='supervisor'}<p>Select the Supervisor role to open the management view.</p>
{:else}
 <button onclick={refresh} disabled={loading}>Refresh KPIs</button>
 {#if loading}<p>Loading KPIs…</p>{/if}{#if error}<p role="alert">{error}</p>{/if}
 {#if report}
 <p>Weeks start Monday in UTC. Select a metric to inspect its source records.</p>
 {#if !report.weeks.length}<p>No reportable partner events received yet.</p>{/if}
 {#each report.weeks as week(week.week)}
  <section><h2>Week of {week.week}</h2><p>{week.delivered_orders} delivered orders</p>
  <div class="metrics">{#each metrics as metric (metric)}<button class="metric" disabled={week[metric]===null} onclick={()=>selected={week:week.week,metric,rows:week.evidence[metric]}}><span>{metricNames[metric]}</span><strong>{formatMetric(metric,week[metric])}</strong>{#if metric==='on_time_delivery_rate'&&week[metric]!==null}<span class="bar" style={`width:${week[metric]*100}%`} aria-hidden="true"></span>{/if}</button>{/each}</div>
  </section>
 {/each}
 {#if selected}<section aria-live="polite"><h2>{metricNames[selected.metric]} - week of {selected.week}</h2>
 {#if !selected.rows.length}<p>No source records for this metric.</p>{/if}
 <ul>{#each selected.rows as row,i(i)}<li>{#if row.order_number}<a href={`/orders/${encodeURIComponent(row.order_number)}`}>{row.order_number}</a>{:else}{row.reference} - stock report without an accepted order{/if} - {formatEvidence(selected.metric,row.value)}</li>{/each}</ul></section>{/if}
 <section><h2>Missing reporting inputs</h2><ul>{#each report.missing_inputs as input, i (i)}<li>{input}</li>{/each}</ul></section>
 <section><h2>Capacity and forecast due orders</h2><p>Partner capacity feeds have not been supplied. <a href="/capacity">Capacity planning</a> compares supervisor-entered limits with forecast due orders.</p>
 <table><thead><tr><th>Date</th><th>Forecast orders due</th><th>Print capacity</th><th>DHL capacity</th></tr></thead><tbody>{#each report.forecast_due_orders as day, i (i)}<tr><td>{day.date}</td><td>{day.orders}</td><td>Not supplied</td><td>Not supplied</td></tr>{/each}</tbody></table></section>
 {/if}
{/if}
<style>button,select{font:inherit;padding:.5rem}section{margin:1.5rem 0}.metrics{display:flex;flex-wrap:wrap;gap:.75rem}.metric{display:flex;flex-direction:column;gap:.5rem;min-width:12rem;text-align:left;background:white;border:1px solid #777}.metric:disabled{color:#555;background:#f4f4f4}.bar{height:.5rem;background:#166534;min-width:0}table{border-collapse:collapse}th,td{text-align:left;padding:.5rem;border-bottom:1px solid #ddd}[role=alert]{color:#b00020}</style>
