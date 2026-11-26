# dhl service

Backend service for the **dhl** partner. Port `3005`. Reached through the gateway at `/dhl/...` (the gateway strips the prefix).

This is still the template car-service (Express + Prisma 7 + SQLite): `GET /cars` is placeholder code. Replace the `Car` model, routes and service with this partner's own logic (see `contracts.md`).

## Run locally

```bash
cp .env.example .env
npm install            # also generates the Prisma client
npm run prisma:migrate
npm run prisma:seed
npm run dev            # http://localhost:3005
```
