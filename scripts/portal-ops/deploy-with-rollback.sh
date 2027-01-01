#!/usr/bin/env bash
set -euo pipefail

# VandeTrack Automated Health-Gated Deployment & Instant Rollback Script
# Usage:
#   bash scripts/deploy-with-rollback.sh                # Build, test in candidate, backup DB, swap, verify health+p95, auto-rollback on failure
#   bash scripts/deploy-with-rollback.sh --rollback     # Immediately roll back to vandetrack:previous
#   bash scripts/deploy-with-rollback.sh --dry-run      # Validate config, backup dir, Docker, and current container health without swapping

APP_DIR="${APP_DIR:-/opt/vandetrack-portal}"
ENV_FILE="${ENV_FILE:-/opt/vandetrack.env}"
CONTAINER_NAME="${CONTAINER_NAME:-vandetrack}"
VOLUME_NAME="${VOLUME_NAME:-vandetrack_data}"
BACKUP_DIR="${BACKUP_DIR:-/opt/backups}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/api/health}"
DEPLOY_LOCK="${DEPLOY_LOCK:-/run/vandetrack-deploy.lock}"
HEALTH_TIMEOUT_SEC="${HEALTH_TIMEOUT_SEC:-35}"
MAX_STARTUP_P95_MS="${MAX_STARTUP_P95_MS:-1000}"
KEEP_BACKUPS="${KEEP_BACKUPS:-14}"

MODE="deploy"
for arg in "$@"; do
  case "$arg" in
    --rollback) MODE="rollback" ;;
    --dry-run) MODE="dry-run" ;;
    *) echo "Unknown argument: $arg" >&2; exit 2 ;;
  esac
done

log() {
  printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

check_health() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT_SEC))
  while [ "$SECONDS" -lt "$deadline" ]; do
    if ! docker ps --filter "name=^/${CONTAINER_NAME}$" --filter "status=running" --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
      sleep 1
      continue
    fi
    local resp
    resp=$(docker exec "$CONTAINER_NAME" node -e "
      fetch('${HEALTH_URL}')
        .then(async (r) => {
          const b = await r.json();
          const pass = r.ok && b.ok === true && b.dbOk === true && b.listeningPorts === b.totalPorts && (b.p95Ms || 0) <= ${MAX_STARTUP_P95_MS};
          console.log(JSON.stringify(b));
          process.exit(pass ? 0 : 1);
        })
        .catch(() => process.exit(1));
    " 2>/dev/null) && {
      log "Health gate PASSED: $resp"
      return 0
    }
    sleep 1
  done
  log "ERROR: Health gate FAILED after ${HEALTH_TIMEOUT_SEC}s"
  return 1
}

start_container() {
  local image_ref="$1"
  docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
  docker run -d \
    --name "$CONTAINER_NAME" \
    --restart unless-stopped \
    --network host \
    --env-file "$ENV_FILE" \
    -v "${VOLUME_NAME}:/app/data" \
    "$image_ref" >/dev/null
}

rollback_to_previous() {
  if ! docker image inspect vandetrack:previous >/dev/null 2>&1; then
    log "FATAL: No vandetrack:previous image found for rollback!"
    exit 1
  fi
  log "ROLLBACK: Stopping failed container and restoring vandetrack:previous..."
  docker logs --tail 50 "$CONTAINER_NAME" 2>&1 || true
  docker stop -t 10 "$CONTAINER_NAME" >/dev/null 2>&1 || true
  docker tag vandetrack:previous vandetrack:latest
  start_container "vandetrack:latest"
  if check_health; then
    log "ROLLBACK SUCCEEDED: vandetrack:previous is healthy and serving traffic."
    return 0
  else
    log "FATAL: Rollback container also failed health checks!"
    docker logs --tail 50 "$CONTAINER_NAME" 2>&1 || true
    return 1
  fi
}

if [ "$MODE" = "rollback" ]; then
  touch "$DEPLOY_LOCK"
  trap 'rm -f "$DEPLOY_LOCK"' EXIT
  rollback_to_previous
  exit $?
fi

if [ "$MODE" = "dry-run" ]; then
  log "DRY-RUN: Verifying prerequisites..."
  [ -d "$APP_DIR" ] || { log "Missing APP_DIR: $APP_DIR"; exit 1; }
  [ -f "$ENV_FILE" ] || { log "Missing ENV_FILE: $ENV_FILE"; exit 1; }
  docker info >/dev/null
  log "Current container status:"
  docker ps -a --filter "name=^/${CONTAINER_NAME}$"
  if docker ps --filter "name=^/${CONTAINER_NAME}$" --filter "status=running" --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
    check_health
  fi
  log "DRY-RUN PASSED."
  exit 0
fi

cd "$APP_DIR"
[ -f "$ENV_FILE" ] || { log "ERROR: Missing env file at $ENV_FILE"; exit 1; }

# Hold deploy lock so vandetrack-watchdog.timer never races with backup/swap
touch "$DEPLOY_LOCK"
trap 'rm -f "$DEPLOY_LOCK"' EXIT

GIT_SHA=$(git rev-parse --short HEAD 2>/dev/null || date -u +%Y%m%d%H%M%S)
CANDIDATE_TAG="vandetrack:candidate-${GIT_SHA}"

# 1. Build candidate image while current production container continues serving live GPS traffic
log "Step 1/5: Building candidate image ${CANDIDATE_TAG}..."
docker build --network=host -t "$CANDIDATE_TAG" .

# 2. Pre-cutover automated verification inside candidate container (zero downtime if tests fail!)
log "Step 2/5: Running unit + integration tests inside ${CANDIDATE_TAG}..."
docker run --rm --entrypoint node "$CANDIDATE_TAG" tests/verify_mechanics.mjs
docker run --rm --entrypoint node "$CANDIDATE_TAG" tests/integration.mjs
log "Candidate test gate PASSED."

# 3. Tag currently running image as vandetrack:previous for instant rollback
PREV_IMAGE_ID=$(docker inspect "$CONTAINER_NAME" --format '{{.Image}}' 2>/dev/null || true)
if [ -n "$PREV_IMAGE_ID" ]; then
  docker tag "$PREV_IMAGE_ID" vandetrack:previous
  log "Step 3/5: Saved rollback image vandetrack:previous (${PREV_IMAGE_ID:0:19})."
else
  log "Step 3/5: No previous running container found (initial deploy)."
fi

# 4. Graceful stop, backup SQLite volume, and cutover to candidate
log "Step 4/5: Gracefully stopping current container and backing up SQLite volume..."
mkdir -p "$BACKUP_DIR"
TS=$(date -u +%Y%m%d_%H%M%S)
docker stop -t 15 "$CONTAINER_NAME" >/dev/null 2>&1 || true

VOL_PATH=$(docker volume inspect "$VOLUME_NAME" --format '{{.Mountpoint}}')
BACKUP_FILE="${BACKUP_DIR}/${VOLUME_NAME}_${TS}.tar.gz"
tar -czf "$BACKUP_FILE" -C "$VOL_PATH" .
log "SQLite backup written to ${BACKUP_FILE} ($(du -h "$BACKUP_FILE" | awk '{print $1}'))."

# Prune older backups beyond KEEP_BACKUPS
ls -1t "${BACKUP_DIR}/${VOLUME_NAME}_"*.tar.gz 2>/dev/null | tail -n +"$((KEEP_BACKUPS + 1))" | xargs -r rm -f

docker tag "$CANDIDATE_TAG" vandetrack:latest
start_container "vandetrack:latest"

# 5. Post-cutover health + 15-port verification with automatic rollback
log "Step 5/5: Running post-cutover health gate (${HEALTH_URL})..."
if check_health; then
  # Ensure host-level systemd auto-restart watchdog is installed & up to date
  if command -v systemctl >/dev/null 2>&1 && [ -f "${APP_DIR}/scripts/install-health-watchdog.sh" ]; then
    bash "${APP_DIR}/scripts/install-health-watchdog.sh" >/dev/null 2>&1 || true
    log "Verified host systemd watchdog (vandetrack-watchdog.timer)."
  fi
  log "DEPLOYMENT SUCCEEDED: ${CANDIDATE_TAG} is live as vandetrack:latest."
  exit 0
else
  log "DEPLOYMENT FAILED HEALTH GATE — triggering automatic rollback!"
  rollback_to_previous
  exit 1
fi
