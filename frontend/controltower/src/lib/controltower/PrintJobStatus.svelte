<script lang="ts">
  import {
    formatPrintTime,
    loadPrintJobStatus,
    printJobPhotoUrl,
    printJobStatusLabel,
    printJobSummary,
    type PrintJobStatusResult,
  } from './printJobStatus';

  // US-PR-12: the operator asks printing how far the print jobs of this order are, without contacting the print shop
  let { orderNumber }: { orderNumber: string } = $props();

  let result = $state<PrintJobStatusResult | null>(null);
  let checkedAt = $state<string | null>(null);
  let checking = $state(false);

  async function check() {
    checking = true;
    result = await loadPrintJobStatus(orderNumber);
    checkedAt = new Date().toLocaleTimeString('nl-NL');
    checking = false;
  }
</script>

<section aria-labelledby="print-status-heading">
  <div class="heading">
    <h2 id="print-status-heading">Print status</h2>
    <button onclick={check} disabled={checking}>{checking ? 'Checking…' : 'Check print status'}</button>
  </div>

  {#if !result}
    <p>Ask printing how far the print jobs of this order are.</p>
  {:else if result.kind === 'found'}
    <p>{printJobSummary(result.jobs)} <small>Checked at {checkedAt}.</small></p>
    <table>
      <caption class="visually-hidden">Print status per order line</caption>
      <thead><tr><th>Line</th><th>Print job</th><th>Status</th><th>Last status change</th><th>Photo</th></tr></thead>
      <tbody>
        {#each result.jobs as job (job.print_job_id)}
          <tr>
            <td>{job.line_number}</td>
            <td>{job.print_number}</td>
            <td>
              {printJobStatusLabel(job.status)}
              {#if job.status === 'machine_breakdown' && job.expected_repair_at}
                <small>(repair expected {formatPrintTime(job.expected_repair_at)})</small>
              {/if}
            </td>
            <td><time datetime={job.updated_at}>{formatPrintTime(job.updated_at)}</time></td>
            <td>
              <!-- US-PR-10: which photo file was used, so a mix-up can be traced back -->
              {#if printJobPhotoUrl(job)}
                <a href={printJobPhotoUrl(job)} target="_blank" rel="noopener">View photo</a>
                <small class="file-name">{job.photo_file_name}</small>
              {:else}
                <small>No photo</small>
              {/if}
            </td>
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
  small { color: #555; }
  .file-name { display: block; word-break: break-all; }
  [role="alert"] { color: #b00020; }
  .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
