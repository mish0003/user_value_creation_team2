<script lang="ts">
 import {onMount} from 'svelte';
 import {api} from '#lib/api.js';
 import {loadRole,saveRole,type Role} from '#lib/controltower/role.ts';
 import {loadCapacity,saveCapacity,planningStatus,formatPlanningDate,formatPlanningTimestamp,type CapacityDay} from '#lib/controltower/capacityPlanning.ts';
 let role=$state<Role>('operator'),days=$state<CapacityDay[]>([]),from=$state(''),to=$state(''),date=$state('');
 let partner=$state('printing'),limit=$state<number|undefined>(),operator=$state(''),error=$state(''),notice=$state(''),busy=$state(false);
 function today(){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const p=Object.fromEntries(parts.map(p=>[p.type,p.value]));return `${p.year}-${p.month}-${p.day}`;}
 async function refresh(){error='';if(role!=='supervisor'){days=[];return;}busy=true;try{days=await loadCapacity(from,to);}catch(e){error=e instanceof Error?e.message:'Capacity plans unavailable.';}finally{busy=false;}}
 async function save(){
  if(limit===undefined||!Number.isInteger(limit)||limit<0||!operator.trim()||!date){error='Enter a date, your name and a whole number of orders (zero is allowed).';return;}
  busy=true;error='';notice='';try{await saveCapacity(partner,date,limit,operator.trim());notice='Planning limit saved.';await refresh();}catch(e){error=e instanceof Error?e.message:'Unable to save.';}finally{busy=false;}
 }
 async function remove(){if(!date)return;busy=true;error='';notice='';try{await api(`/controltower/api/management/capacity/${partner}/${date}?role=supervisor`,{method:'DELETE'});notice='Planning limit removed. This date is now not supplied.';await refresh();}catch(e){error=e instanceof Error?e.message:'Unable to remove.';}finally{busy=false;}}
 function changeRole(){saveRole(role);void refresh();}
 onMount(()=>{from=today();date=from;to=new Date(Date.parse(from)+13*86400000).toISOString().slice(0,10);role=loadRole();void refresh();});
</script>
<svelte:head><title>Capacity planning — Control Tower</title></svelte:head>
<h1>Capacity planning</h1>
<p>Compare forecast orders due with supervisor-entered daily planning limits.</p>
<label>Role <select bind:value={role} onchange={changeRole}><option value="operator">Operator</option><option value="supervisor">Supervisor</option></select></label>
{#if role!=='supervisor'}<p>Select Supervisor to view and edit capacity plans.</p>
{:else}
 <section class="planning-note"><h2>Planning basis</h2><p>All values are in orders per day. Forecast demand counts open orders by promised delivery date; it is not a printing schedule or DHL booking forecast. Limits are entered here after agreement with the partner. No partner system is changed. Missing limits stay “Not supplied”.</p></section>
 <section><h2>Daily comparison</h2>
 <form onsubmit={e=>{e.preventDefault();void refresh();}}><label>From <input type="date" bind:value={from} required/></label><label>To <input type="date" bind:value={to} required/></label><button disabled={busy}>Show dates</button></form>
 {#if busy}<p role="status">Updating capacity plans…</p>{/if}
 {#if error}<p role="alert">{error}</p>{/if}{#if notice}<p role="status">{notice}</p>{/if}
 <div class="table-scroll"><table><caption>Daily capacity and forecast orders. Ranges can contain up to 31 days.</caption><thead><tr><th>Date</th><th>Forecast orders</th><th>Printing limit</th><th>Printing outlook</th><th>DHL limit</th><th>DHL outlook</th></tr></thead>
 <tbody>{#each days as day(day.date)}<tr><th scope="row">{formatPlanningDate(day.date)}</th><td>{day.forecast_orders}</td><td>{day.printing.planned_orders??'Not supplied'}</td><td class:over={day.printing.over_capacity}>{planningStatus(day.printing)}</td><td>{day.dhl.planned_orders??'Not supplied'}</td><td class:over={day.dhl.over_capacity}>{planningStatus(day.dhl)}</td></tr>{/each}</tbody></table></div></section>
 <section><h2>Set a planning limit</h2><p>Enter an agreed limit. Zero means no capacity; remove a limit to mark it unknown.</p>
 <form onsubmit={e=>{e.preventDefault();void save();}}>
 <label>Partner <select bind:value={partner}><option value="printing">Printing</option><option value="dhl">DHL</option></select></label>
 <label>Date <input type="date" bind:value={date} required/></label>
 <label>Orders per day <input type="number" min="0" max="1000000" step="1" bind:value={limit} required/></label>
 <label>Your name <input bind:value={operator} maxlength="100" required/></label>
 <button disabled={busy}>Save limit</button><button type="button" disabled={busy||!date} onclick={remove}>Remove limit</button></form>
 <details><summary>Who supplied these limits?</summary><ul>{#each days as day}{#each ['printing','dhl'] as p}{@const plan=p==='printing'?day.printing:day.dhl}{#if plan.updated_by}<li>{formatPlanningDate(day.date)} — {p}: {plan.planned_orders} orders, entered by {plan.updated_by} at {formatPlanningTimestamp(plan.updated_at!)} (Amsterdam)</li>{/if}{/each}{/each}</ul></details>
 </section>
{/if}
<style>
 section{margin:1.5rem 0}form{display:flex;align-items:end;gap:1rem;flex-wrap:wrap;margin:1rem 0}label{display:flex;flex-direction:column;gap:.4rem}input,select,button{padding:.6rem;font:inherit}.table-scroll{overflow:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:.75rem;border-bottom:1px solid #ddd}caption{text-align:left;margin-bottom:.75rem}.over,[role=alert]{color:#b00020}.over{font-weight:700}.planning-note{border-left:3px solid #1a4d8f;padding-left:1rem}
</style>
