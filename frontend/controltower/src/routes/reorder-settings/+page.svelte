<script lang="ts">
  import { onMount } from 'svelte';
  import {
    loadReorderSettings,
    reorderSettingsError,
    saveReorderSettings,
    type ReorderSettingsOutcome,
    type ReorderSettingsRow,
  } from '#lib/controltower/reorderSettings.ts';
  import { canChangeReorderSettings, loadRole, ROLE_LABELS, saveRole, type Role } from '#lib/controltower/role.ts';

  // US-CT-04: a supervisor changes the reorder point and reorder quantity per SKU; the warehouse applies them (US-WH-16)
  let role = $state<Role>('operator');
  let rows = $state<ReorderSettingsRow[]>([]);
  // The values typed per SKU, filled in with the current ones
  const drafts = $state<Record<string, { point: number | null; quantity: number | null }>>({});
  let isLoading = $state(true);
  let unavailable = $state(false);
  let busySku = $state<string | null>(null);
  let outcome = $state<Omit<ReorderSettingsOutcome, 'row'> | null>(null);

  let canChange = $derived(canChangeReorderSettings(role));

  function fillDraft(row: ReorderSettingsRow) {
    drafts[row.sku] = { point: row.reorder_point, quantity: row.reorder_quantity };
  }

  async function refresh() {
    const result = await loadReorderSettings();
    rows = result.rows;
    unavailable = result.unavailable;
    rows.forEach(fillDraft);
    isLoading = false;
  }

  function chooseRole(next: Role) {
    role = next;
    saveRole(next);
    outcome = null;
  }

  async function save(row: ReorderSettingsRow) {
    const draft = drafts[row.sku];
    const error = reorderSettingsError(draft.point, draft.quantity);
    if (error) {
      outcome = { kind: 'error', message: `${row.sku}: ${error}` };
      return;
    }

    busySku = row.sku;
    const result = await saveReorderSettings(row.sku, draft.point!, draft.quantity!, role);
    busySku = null;
    outcome = { kind: result.kind, message: result.message };
    if (result.row) {
      // Show the saved values straight away
      rows = rows.map((current) => (current.sku === row.sku ? result.row! : current));
      fillDraft(result.row);
    }
  }

  onMount(() => {
    role = loadRole();
    void refresh();
  });
</script>

<svelte:head><title>Control Tower - reorder settings</title></svelte:head>
<section>
  <header>
    <h1>Reorder settings</h1>
    <button onclick={refresh}>Refresh</button>
  </header>
  <p>The reorder point and reorder quantity per SKU. The warehouse re-orders from Hong Kong when the available stock drops below the reorder point.</p>

  <fieldset class="role">
    <legend>Your role</legend>
    {#each Object.entries(ROLE_LABELS) as [value, label] (value)}
      <label>
        <input type="radio" name="role" value={value} checked={role === value} onchange={() => chooseRole(value as Role)} />
        {label}
      </label>
    {/each}
  </fieldset>
  {#if !canChange}
    <p class="note">Only a supervisor can change the reorder settings. Choose Supervisor above to change them.</p>
  {/if}

  {#if outcome}
    <p class="outcome {outcome.kind}" role={outcome.kind === 'error' ? 'alert' : 'status'}>{outcome.message}</p>
  {/if}

  {#if isLoading}
    <p>Loading reorder settings…</p>
  {:else if unavailable}
    <p role="alert" class="error">The reorder settings are currently unavailable. Check that the warehouse is running and try Refresh.</p>
  {:else if rows.length === 0}
    <p>The warehouse has no products yet.</p>
  {:else}
    <div class="table-scroll">
      <table>
        <caption>Reorder point and reorder quantity per SKU</caption>
        <thead>
          <tr><th>SKU</th><th>Product</th><th class="number">Available</th><th class="number">Reorder point</th><th class="number">Reorder quantity</th>{#if canChange}<th><span class="visually-hidden">Save</span></th>{/if}</tr>
        </thead>
        <tbody>
          {#each rows as row (row.sku)}
            <tr>
              <th scope="row">{row.sku}</th>
              <td>{row.name}{row.size ? `, ${row.size}` : ''}{row.colour ? `, ${row.colour}` : ''}</td>
              <td class="number">
                {row.available_quantity}
                {#if row.below_reorder_point}<span class="low">(below reorder point)</span>{/if}
              </td>
              {#if canChange && drafts[row.sku]}
                <td class="number">
                  <input type="number" min="0" step="1" bind:value={drafts[row.sku].point} aria-label="Reorder point of {row.sku}" />
                </td>
                <td class="number">
                  <input type="number" min="1" step="1" bind:value={drafts[row.sku].quantity} aria-label="Reorder quantity of {row.sku}" />
                </td>
                <td><button onclick={() => save(row)} disabled={busySku === row.sku}>{busySku === row.sku ? 'Saving…' : 'Save'}</button></td>
              {:else}
                <td class="number">{row.reorder_point}</td>
                <td class="number">{row.reorder_quantity}</td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>

<style>
  header { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
  button { padding: 0.5rem 0.75rem; font: inherit; cursor: pointer; }
  button:disabled { cursor: wait; }
  .role { display: flex; gap: 1rem; margin: 1rem 0; padding: 0.5rem 1rem; border: 1px solid #ddd; }
  .role label { display: flex; align-items: center; gap: 0.35rem; }
  .note { color: #555; }
  .outcome { padding: 0.75rem 1rem; }
  .outcome.success { background: #e6f4ea; color: #1e6b34; }
  .outcome.warning { background: #fff4e5; color: #6b4100; }
  .outcome.error { background: #fff5f5; }
  .table-scroll { overflow-x: auto; margin-bottom: 1.5rem; }
  table { width: 100%; border-collapse: collapse; }
  caption { text-align: left; padding-bottom: 0.75rem; }
  th, td { text-align: left; padding: 0.5rem; border-bottom: 1px solid #ddd; }
  .number { text-align: right; }
  input { width: 6rem; padding: 0.4rem; font: inherit; text-align: right; }
  .low { display: block; font-size: 0.85rem; font-weight: 600; }
  .error, .low { color: #b00020; }
  .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
