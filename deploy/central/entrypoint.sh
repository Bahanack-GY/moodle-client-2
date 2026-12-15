#!/bin/sh
# Central server container start:
#   1. apply pending central Prisma migrations (packages/db: migrate:central:deploy)
#   2. start the NestJS server
# A failed migration stops the container (it restarts and retries): the server
# never runs against a schema it does not expect.
set -eu

if [ -z "${DATABASE_URL:-}" ]; then
  echo "[central] DATABASE_URL is not set" >&2
  exit 1
fi

echo "[central] applying database migrations..."
cd /app/server/node_modules/@mc/db
attempt=1
# The database container may still be starting on the very first boot.
until npm run --silent migrate:central:deploy; do
  if [ "$attempt" -ge 10 ]; then
    echo "[central] migrations failed after $attempt attempts" >&2
    exit 1
  fi
  attempt=$((attempt + 1))
  echo "[central] retrying migrations in 5 s ($attempt/10)..."
  sleep 5
done

echo "[central] starting server..."
cd /app/server
exec node dist/main.js
