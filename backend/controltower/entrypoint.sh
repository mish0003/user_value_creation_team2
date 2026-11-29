#!/bin/sh
set -e

echo "Running database migrations..."
npm run prisma:deploy

# Opt-in: SEED_DATABASE=true creates the demo order if it does not already exist
if [ "$SEED_DATABASE" = "true" ]; then
  echo "Seeding database..."
  npx tsx prisma/seed.ts
fi

exec node dist/server.js
