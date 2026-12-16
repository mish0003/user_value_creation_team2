<script>
	// #280: the design base (colours, font, buttons) for every page
	import '../app.css';

	let { children } = $props();
</script>

<!-- The only <main> of the app; the pages inside it use normal elements (#280: no nested <main>) -->
<main>
	{@render children()}
</main>
