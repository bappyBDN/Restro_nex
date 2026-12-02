#!/bin/sh
# Container entrypoint: apply migrations, optionally seed the demo restaurant, then start the API.
set -e

echo "Applying database migrations..."
python -m alembic upgrade head

if [ "${SEED_DEMO:-false}" = "true" ]; then
  echo "Seeding demo data (skipped automatically if it already exists)..."
  RUN_WORKER=false python -m app.seed || echo "Demo seed failed — continuing to start the API"
fi

echo "Starting RestoNex on port ${PORT:-8000}"
exec python -m uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --proxy-headers --forwarded-allow-ips="*"
