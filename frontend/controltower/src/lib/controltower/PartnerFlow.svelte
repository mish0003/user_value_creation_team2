<script lang="ts">
  import type { PartnerKey } from './dashboard';
  let {stages,selected,loading=false,ordersUnavailable=false,problemsUnavailable=false,onselect}: {
    stages:{key:PartnerKey;label:string;orders:number;problems:number}[];
    selected:string;loading?:boolean;ordersUnavailable?:boolean;problemsUnavailable?:boolean;
    onselect:(key:string)=>void;
  }=$props();
  const routes=[
    {name:'Replenishment',partners:['hongkong','dhl','warehouse']},
    {name:'Customer fulfilment',partners:['webshop','warehouse','dhl','printing','dhl','customer']},
  ];
  function stage(key:string){return stages.find(item=>item.key===key);}
</script>
<div class="flow-map">
  {#each routes as route (route.name)}
    <h3>{route.name}</h3>
    <ol aria-label={`${route.name} partner flow`}>
      {#each route.partners as key,index (`${key}-${index}`)}
        {@const partner=stage(key)}
        <li>
          {#if index>0}
            <span class="connector" class:problem={!loading&&!problemsUnavailable&&(partner?.problems??0)>0} class:unknown={loading||problemsUnavailable} aria-hidden="true">⟶</span>
          {/if}
          {#if partner}
            <button aria-pressed={selected===key} onclick={()=>onselect(key)} class:problem={!loading&&!problemsUnavailable&&partner.problems>0}>
              <strong>{partner.label}</strong>
              <span>{loading||problemsUnavailable?'Problems unavailable':`${partner.problems} open problem${partner.problems===1?'':'s'}`}</span>
              <span>Awaiting update: {loading||ordersUnavailable?'Not available':partner.orders}</span>
            </button>
          {:else}<div class="customer"><strong>Customer</strong><span>Delivery destination</span></div>{/if}
        </li>
      {/each}
    </ol>
  {/each}
  <p>Counts are by responsible partner. Repeated partners show the same total, not separate transport-leg counts. Select a partner to inspect its orders and problems.</p>
  {#if stage('unassigned')}
    <button onclick={()=>onselect('unassigned')} aria-pressed={selected==='unassigned'}>Operations / unassigned: {problemsUnavailable?'Problems unavailable':`${stage('unassigned')?.problems} problems`}</button>
  {/if}
</div>
<style>
  h3{margin:12px 0 8px;font-size:13px;font-weight:650}
  ol{display:flex;list-style:none;padding:0;margin:0;gap:0;overflow-x:auto;padding-bottom:8px}
  li{display:flex;align-items:center;flex:1;min-width:0}
  button,.customer{display:flex;flex-direction:column;align-items:flex-start;gap:6px;min-height:96px;min-width:125px;flex:1;padding:12px;text-align:left;background:white;border:1px solid #aebdd0;border-radius:2px;color:#19334f;font:inherit}
  button{cursor:pointer}strong{font-size:13px}span{font-size:12px}
  button.problem{border-color:#9c2536}button.problem span:first-of-type{color:#9c2536;font-weight:700}
  button[aria-pressed=true]{outline:2px solid #174b9a;outline-offset:-3px}
  .connector{flex-shrink:0;width:30px;text-align:center;font-size:27px;color:#405671}
  .connector.problem{color:#9c2536;font-weight:bold}.connector.unknown{color:#596b81}
  p{font-size:12px;margin:6px 0;color:#52647a;max-width:85ch}
  @media(max-width:1100px){li{flex:none}button,.customer{width:140px}}
</style>
