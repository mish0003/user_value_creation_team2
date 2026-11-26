# frontend

One SvelteKit app for all partners. Port `5173`. Talks only to the API gateway (`VITE_GATEWAY_URL`, default `http://localhost:3000`).

```
src/
├── lib/
│   ├── api.js            fetch helper for the gateway (import from "#lib/api.js")
│   ├── partners.js       nav list
│   └── <partner>/        components for that partner
└── routes/
    ├── +layout.svelte    shared nav
    ├── +page.svelte      home
    └── <partner>/        that partner's pages (webshop, warehouse, hongkong, printing, dhl, controltower)
```

## Run locally

```bash
cp .env.example .env
npm install
npm run dev     # http://localhost:5173
```
