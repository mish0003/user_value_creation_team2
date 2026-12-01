# frontend

Each partner has its own standalone SvelteKit app and port. Every app talks to the API gateway (`VITE_GATEWAY_URL`, default `http://localhost:3000`). When running via Docker Compose, Caddy (`frontend/Caddyfile`) also routes `http://<partner>.localhost` to each frontend container.

| Partner | Folder | Docker URL | Direct port |
| --- | --- | --- | --- |
| Web shop | `frontend/webshop` | `http://webshop.localhost` | `5171` |
| Warehouse | `frontend/warehouse` | `http://warehouse.localhost` | `5172` |
| Hong Kong supplier | `frontend/hongkong` | `http://hongkong.localhost` | `5173` |
| Printing | `frontend/printing` | `http://printing.localhost` | `5174` |
| DHL | `frontend/dhl` | `http://dhl.localhost` | `5175` |
| Control tower | `frontend/controltower` | `http://controltower.localhost` | `5176` |

## Run one frontend locally

```bash
cd frontend/dhl
cp .env.example .env
npm ci
npm run dev     # http://localhost:5175
```
