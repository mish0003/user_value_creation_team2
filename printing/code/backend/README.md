# Printing – backend

Backend of the printing partner (PRINTZ) in the GIFTS-4-U control tower.

| Service | Port | Description |
| --- | --- | --- |
| [printing-service](printing-service/) | 3004 | Express + Prisma/SQLite API with the `print_jobs` table. Exposes `GET /api/print-jobs`. See [printing-service/README.md](printing-service/README.md). |
| [auth-service](auth-service/) | 4001 | From the project template. Not used by printing in the Sprint 1 prototype (`contracts.md`: no authentication between services). |
| [api-gateway-service](api-gateway-service/) | 3000 | From the project template. Not used in the Sprint 1 prototype (`contracts.md`: services call each other directly). |

The printing frontend (SvelteKit, port 5174) is in [../frontend](../frontend/).

## Run the printing API

```bash
cd printing-service
cp .env.example .env
npm install            # also generates the Prisma client
npm run prisma:migrate
npm run prisma:seed    # 3 demo print jobs
npm run dev            # http://localhost:3004/api/print-jobs
```

## Run with Docker Compose

```bash
docker compose up --build
```

The printing API is then available at `http://localhost:3004/api/print-jobs`.
