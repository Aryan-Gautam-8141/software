#!/usr/bin/env bash
# =====================================================================
# VandeTrack Production Cloud VPS Deploy Script (with Safety Guards)
# Refuses to launch if default CHANGE_ME_* placeholders remain.
# =====================================================================
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if [[ ! -f .env ]]; then
  echo "ERROR: .env file not found. Copy .env.example -> .env and set strong production secrets."
  exit 1
fi

if grep -qE "CHANGE_ME_|replace-with-strong|change-this-" .env; then
  echo "ERROR: Default placeholder secrets still exist in .env. Update them before deploying."
  exit 1
fi

if grep -qE "CHANGE_ME_" infra/traccar/traccar.xml; then
  echo "ERROR: Default CHANGE_ME_* placeholders still exist in infra/traccar/traccar.xml."
  exit 1
fi

echo "[VandeTrack Deploy] Preflight checks passed!"
echo "[VandeTrack Deploy] Building & launching Docker stack (TimescaleDB, Redis, Traccar v6, API, Web, Caddy)..."
docker compose -f infra/docker-compose.yml --env-file .env up -d --build
docker compose -f infra/docker-compose.yml ps

echo ""
echo "[VandeTrack Deploy] Stack is up!"
echo "Verify preflight status inside API:"
echo "  curl -s http://127.0.0.1:4000/api/ops/preflight || docker compose -f infra/docker-compose.yml logs --tail=40 api"
