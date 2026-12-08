<script>
  let { children } = $props();
</script>

<!-- US-CT-32: the first Tab stop jumps over the menu straight to the page content -->
<a class="skip-link" href="#main-content">Skip to main content</a>

<nav aria-label="Control tower">
  <a href="/">Dashboard</a>
  <a href="/reorder-settings">Reorder settings</a>
  <a href="/management">Management KPIs</a>
</nav>

<main id="main-content" tabindex="-1">
  {@render children()}
</main>

<style>
  main { padding: 1rem; font-family: system-ui, sans-serif; }
  nav { display: flex; gap: 1rem; padding: 0.75rem 1rem 0; font-family: system-ui, sans-serif; }

  /* US-CT-32: keyboard users always see where they are. The browser's own 1px ring was hard to see,
     especially on the pink alert box; this ring is 3px and has a contrast of more than 8:1 with the page. */
  :global(:focus-visible) { outline: 3px solid #1a4d8f; outline-offset: 2px; }
  /* main only gets focus from the skip link, so the next Tab starts in the content; no ring around the whole page */
  main:focus { outline: none; }

  /* Hidden above the page until it gets keyboard focus */
  .skip-link { position: absolute; left: 1rem; top: -3rem; z-index: 10; padding: 0.5rem 1rem; background: #1a4d8f; color: #ffffff; font-family: system-ui, sans-serif; }
  .skip-link:focus { top: 0.5rem; }
</style>
