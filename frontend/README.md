# frontend

Each partner has its own standalone SvelteKit app and port. Every app talks to the API gateway (`VITE_GATEWAY_URL`, default `http://localhost:3000`).

| Partner | Folder | Port |
| --- | --- | --- |
| Web shop | `frontend/webshop` | `5171` |
| Warehouse | `frontend/warehouse` | `5172` |
| Hong Kong supplier | `frontend/hongkong` | `5173` |
| Printing | `frontend/printing` | `5174` |
| DHL | `frontend/dhl` | `5175` |
| Control tower | `frontend/controltower` | `5176` |

## Run one frontend locally

```bash
cd frontend/dhl
cp .env.example .env
npm ci
npm run dev     # http://localhost:5175
```
