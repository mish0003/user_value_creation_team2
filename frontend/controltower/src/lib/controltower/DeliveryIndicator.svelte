<script lang="ts">
 import { deliveryTiming } from './deliveryTiming';
 import type { OrderOverview } from './orders';
 import type { ControlTowerEvent } from './alerts';
 let { order, events, now = new Date() }: {order:OrderOverview; events:ControlTowerEvent[]; now?:Date} = $props();
 let timing = $derived(deliveryTiming(order, events, now));
</script>
<span class:green={timing.health === 'On time'} class:amber={timing.health === 'At risk'} class:red={timing.health === 'Overdue'}>{timing.health}</span>
<style>span { display:inline-block; padding:0.15rem 0.4rem; border-radius:0.25rem; font-weight:600; } .green{color:#14532d;background:#dcfce7}.amber{color:#713f12;background:#fef3c7}.red{color:#7f1d1d;background:#fee2e2}</style>
