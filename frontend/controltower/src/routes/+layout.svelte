<script>
  let { children } = $props();
</script>

<nav aria-label="Control tower">
  <a href="/">Dashboard</a>
  <a href="/reorder-settings">Reorder settings</a>
  <a href="/management">Management KPIs</a>
  <a href="/capacity">Capacity planning</a>
</nav>

<main>
  {@render children()}
</main>

<style>
  main { padding: 1rem; font-family: system-ui, sans-serif; }
  nav { display: flex; gap: 1rem; padding: 0.75rem 1rem 0; font-family: system-ui, sans-serif; }
</style>
