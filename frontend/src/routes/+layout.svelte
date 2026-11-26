<script>
  import { partners } from '#lib/partners.js';
  let { children } = $props();
</script>

<nav>
  <a href="/">Home</a>
  {#each partners as p}
    <a href="/{p.slug}">{p.name}</a>
  {/each}
</nav>

<main>
  {@render children()}
</main>

<style>
  nav { display: flex; gap: 1rem; padding: 1rem; border-bottom: 1px solid #ddd; font-family: system-ui, sans-serif; }
  main { padding: 1rem; font-family: system-ui, sans-serif; }
</style>
