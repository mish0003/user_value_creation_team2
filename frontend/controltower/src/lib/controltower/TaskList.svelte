<script lang="ts">
 import {reviewTimeToUtc} from './time';
 let {onSummary = (_summary: {count:number;unavailable:boolean}) => {}} = $props();
 import {onMount} from 'svelte';
 import {api} from '#lib/api.js';
 type Task={task_id:string;reference:string;issue:string;urgency:string;customer_type:string|null;state:string;assignee:string|null;next_action:string;responsible_party:string;revision:number};
 import {DASHBOARD_REFRESH_MS} from './liveRefresh';
 let tasks=$state<Task[]>([]),operator=$state(''),reviewAt=$state(''),reason=$state(''),error=$state(''),busy=$state(false);
 async function refresh(){try{const result=await api('/controltower/api/tasks');tasks=result.data.tasks;error='';onSummary({count:tasks.length,unavailable:false});}catch{error='Tasks are unavailable. Try again.';onSummary({count:tasks.length,unavailable:true});}}
 async function decide(task:Task,action:'accept'|'defer'){
  if(!operator.trim()){error='Enter your name before deciding a task.';return;}
  if(action==='defer'&&(!reviewAt||!reason.trim())){error='Choose a review time and enter a reason.';return;}
  busy=true;try{await api(`/controltower/api/tasks/${encodeURIComponent(task.task_id)}/decision`,{method:'POST',body:JSON.stringify({action,operator:operator.trim(),revision:task.revision,...(action==='defer'?{review_at:reviewTimeToUtc(reviewAt),reason:reason.trim()}:{})})});await refresh();}catch(e){error=e instanceof Error?e.message:'Unable to save task decision';}finally{busy=false;}
 }
 onMount(()=>{void refresh();const timer=setInterval(()=>{if(!busy)void refresh();},DASHBOARD_REFRESH_MS);return()=>clearInterval(timer);});
</script>
<section aria-labelledby="task-heading"><h2 id="task-heading">Tasks</h2>
 <label>Your name <input bind:value={operator} autocomplete="name" /></label>
 <p>Accepted tasks are assigned to this name. Deferred tasks return at their review time.</p>
 <label>Review time for deferral (Amsterdam) <input type="datetime-local" bind:value={reviewAt}/></label>
 <label>Deferral reason <input bind:value={reason}/></label>
 {#if error}<p role="alert">{error}</p>{/if}
 {#if !tasks.length}<p>No active tasks.</p>{/if}
 <ul>{#each tasks as task(task.task_id)}<li><strong>{task.reference}</strong>: {task.issue}<br/>Urgency: {task.urgency} · Customer: {task.customer_type??'Not order-specific'}<br/>Responsible party: {task.responsible_party}<br/>Next action: {task.next_action}<br/>Status: {task.state}{task.assignee?` - ${task.assignee}`:''}<br/><button disabled={busy} onclick={()=>decide(task,'accept')}>Accept</button> <button disabled={busy} onclick={()=>decide(task,'defer')}>Defer</button></li>{/each}</ul>
</section>
<style>label{display:inline-flex;gap:.5rem;margin:.5rem;align-items:center}input,button{font:inherit;padding:.4rem}li{margin:1rem 0}[role=alert]{color:#b00020}</style>
