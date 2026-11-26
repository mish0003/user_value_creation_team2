# api-gateway

Single entry point for all backend services. Port `3000`.

| Path | Goes to |
| --- | --- |
| `/auth/...` | auth-service (`AUTH_SERVICE_URL`, port 3007) |
| `/webshop/...` | webshop (`WEBSHOP_URL`, port 3001) |
| `/warehouse/...` | warehouse (`WAREHOUSE_URL`, port 3002) |
| `/hongkong/...` | hongkong (`HONGKONG_URL`, port 3003) |
| `/printing/...` | printing (`PRINTING_URL`, port 3004) |
| `/dhl/...` | dhl (`DHL_URL`, port 3005) |
| `/controltower/...` | controltower (`CONTROLTOWER_URL`, port 3006) |

The prefix is removed before forwarding: `GET /warehouse/cars` → `GET http://warehouse:3002/cars`.

To add a service, add one line to `SERVICES` in `src/routes/services.ts`.

## Run locally

```bash
cp .env.example .env
npm install
npm run dev
```
