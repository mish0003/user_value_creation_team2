<script>
  import { partners } from '#lib/partners.js';
</script>

<h1>GIFTS-4-U</h1>
<ul>
  {#each partners as p}
    <li><a href="/{p.slug}">{p.name}</a></li>
  {/each}
</ul>
