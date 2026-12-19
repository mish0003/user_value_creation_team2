<script lang="ts">
 import { deliveryTiming } from './deliveryTiming';
 import type { OrderOverview } from './orders';
 import type { ControlTowerEvent } from './alerts';
 let { order, events, now = new Date() }: {order:OrderOverview; events:ControlTowerEvent[]; now?:Date} = $props();
 let timing = $derived(deliveryTiming(order, events, now));
</script>
<span>{timing.outcome}</span>
<style>span { display:inline; font-size:0.9em; }</style>
