#!/usr/bin/env bash
# Deploys the pushed main branch to the NAS: pulls the clone, rebuilds the image, restarts, and
# waits for the health check. Run from the laptop: deploy/deploy.sh
set -euo pipefail
HOST="${SPLITITER_HOST:-nas}"
DIR=/srv/stacks/splititer

ssh "$HOST" bash -s <<EOF
set -euo pipefail
cd $DIR
git -C src pull --quiet --ff-only origin main
cp src/deploy/compose.yaml compose.yaml
docker compose build --quiet
docker compose up -d
for i in \$(seq 1 30); do
  if curl -fsS http://127.0.0.1:8787/healthz >/dev/null; then echo "healthy at \$(git -C src rev-parse --short HEAD)"; exit 0; fi
  sleep 2
done
echo "not healthy after 60s" >&2
docker compose logs --tail 50 splititer >&2
exit 1
EOF
