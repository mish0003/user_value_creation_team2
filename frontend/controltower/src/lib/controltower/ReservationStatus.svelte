<script lang="ts">
  import { formatTimestamp } from './time';
  import {
    loadReservationStatus,
    reservationStatusLabel,
    reservationSummary,
    type ReservationStatusResult,
  } from './reservationStatus';

  // US-WH-14: the operator asks the warehouse whether stock is held for this order
  let { orderNumber }: { orderNumber: string } = $props();

  let result = $state<ReservationStatusResult | null>(null);
  let checkedAt = $state<string | null>(null);
  let checking = $state(false);

  async function check() {
    checking = true;
    result = await loadReservationStatus(orderNumber);
    checkedAt = formatTimestamp(new Date().toISOString());
    checking = false;
  }
</script>

<section aria-labelledby="reservation-heading">
  <div class="heading">
    <h2 id="reservation-heading">Warehouse reservation</h2>
    <button onclick={check} disabled={checking}>{checking ? 'Checking…' : 'Check reservation'}</button>
  </div>

  {#if !result}
    <p>Ask the warehouse whether stock is held for this order.</p>
  {:else if result.kind === 'found'}
    <p>{reservationSummary(result.lines)} <small>Checked at {checkedAt}.</small></p>
    <table>
      <caption class="visually-hidden">Reservation status per order line</caption>
      <thead><tr><th>Line</th><th>SKU</th><th class="number">Quantity</th><th>Status</th><th>Reference</th></tr></thead>
      <tbody>
        {#each result.lines as line (line.reservation_ref)}
          <tr>
            <td>{line.line_number}</td>
            <td>{line.sku}</td>
            <td class="number">{line.quantity}</td>
            <td>{reservationStatusLabel(line.status)}</td>
            <td>{line.reservation_ref}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {:else}
    <p role={result.kind === 'unavailable' ? 'alert' : 'status'}>{result.message} <small>Checked at {checkedAt}.</small></p>
  {/if}
</section>

<style>
  section { margin-top: 1.5rem; }
  .heading { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
  button { padding: 0.5rem 0.75rem; font: inherit; cursor: pointer; }
  button:disabled { cursor: wait; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 0.5rem; border-bottom: 1px solid #ddd; }
  .number { text-align: right; }
  small { color: #555; }
  [role="alert"] { color: #b00020; }
  .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
