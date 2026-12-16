<script>
  import '../app.css';
  import { page } from '$app/state';
  let { children } = $props();
</script>

<a class="skip-link" href="#main-content">Skip to main content</a>
<nav class="ct-nav" aria-label="Control tower">
  <div class="ct-brand"><span class="ct-mark" aria-hidden="true">CT</span><div>GIFTS-4-U<small>Control Tower</small></div></div>
  <span class="ct-nav-label">Workspace</span>
  <a href="/" class:ct-current={page.url.pathname === '/'} aria-current={page.url.pathname === '/' ? 'page' : undefined}>Dashboard</a>
  <a href="/history" class:ct-current={page.url.pathname === '/history'} aria-current={page.url.pathname === '/history' ? 'page' : undefined}>Completed orders</a>
  <a href="/reorder-settings" class:ct-current={page.url.pathname === '/reorder-settings'} aria-current={page.url.pathname === '/reorder-settings' ? 'page' : undefined}>Reorder settings</a>
  <a href="/management" class:ct-current={page.url.pathname === '/management'} aria-current={page.url.pathname === '/management' ? 'page' : undefined}>Management KPIs</a>
  <a href="/capacity" class:ct-current={page.url.pathname === '/capacity'} aria-current={page.url.pathname === '/capacity' ? 'page' : undefined}>Capacity planning</a>
</nav>

<main class="ct-main" id="main-content" tabindex="-1">
  {@render children()}
</main>