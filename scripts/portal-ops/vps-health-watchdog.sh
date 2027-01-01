#!/usr/bin/env bash
set -euo pipefail

# VandeTrack Host-Level Self-Healing Watchdog
# Runs every 30s via systemd timer (vandetrack-watchdog.timer).
# Automatically restarts the `vandetrack` container if it crashes, exits,
# hangs (frozen event loop), or fails `/api/health`, then sends Telegram/Webhook alerts.

CONTAINER_NAME="${CONTAINER_NAME:-vandetrack}"
ENV_FILE="${ENV_FILE:-/opt/vandetrack.env}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/api/health}"
DEPLOY_LOCK="${DEPLOY_LOCK:-/run/vandetrack-deploy.lock}"
FAIL_FILE="${FAIL_FILE:-/run/vandetrack-watchdog.fails}"
RESTART_HISTORY_FILE="${RESTART_HISTORY_FILE:-/run/vandetrack-watchdog.restarts}"
LOG_FILE="${LOG_FILE:-/var/log/vandetrack-restarts.log}"
FAIL_THRESHOLD="${WATCHDOG_FAIL_THRESHOLD:-2}"
MAX_RESTARTS_15M="${WATCHDOG_MAX_RESTARTS_15M:-5}"
RECOVERY_WAIT_SEC="${WATCHDOG_RECOVERY_WAIT_SEC:-30}"

log() {
  printf '[%s] [watchdog] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" | tee -a "$LOG_FILE" >/dev/null
}

read_env_var() {
  local key="$1"
  [ -f "$ENV_FILE" ] || return 0
  grep -E "^${key}=" "$ENV_FILE" | tail -n 1 | cut -d '=' -f 2- | tr -d '\r' | sed 's/^["'\'']//;s/["'\'']$//' || true
}

send_alert() {
  local msg="$1"
  local tg_token tg_chat webhook_url
  tg_token="$(read_env_var ERROR_TELEGRAM_BOT_TOKEN)"
  tg_chat="$(read_env_var ERROR_TELEGRAM_CHAT_ID)"
  webhook_url="$(read_env_var ERROR_ALERT_WEBHOOK_URL)"

  if [ -n "$tg_token" ] && [ -n "$tg_chat" ]; then
    curl -fsS --max-time 6 -X POST "https://api.telegram.org/bot${tg_token}/sendMessage" \
      --data-urlencode "chat_id=${tg_chat}" \
      --data-urlencode "text=${msg}" \
      --data-urlencode "disable_web_page_preview=true" >/dev/null 2>&1 || true
  fi

  if [ -n "$webhook_url" ]; then
    local escaped
    escaped=$(printf '%s' "$msg" | python3 -c 'import json,sys; s=sys.stdin.read(); print(json.dumps({"text": s, "content": s, "service": "vandetrack-portal", "reason": "WATCHDOG_RESTART"}))' 2>/dev/null || true)
    if [ -n "$escaped" ]; then
      curl -fsS --max-time 6 -X POST -H "Content-Type: application/json" -d "$escaped" "$webhook_url" >/dev/null 2>&1 || true
    fi
  fi
}

mkdir -p "$(dirname "$LOG_FILE")"

# 1. Skip cleanly while deploy-with-rollback.sh holds a fresh deploy lock (< 10 min)
if [ -f "$DEPLOY_LOCK" ]; then
  lock_age=$(( $(date +%s) - $(stat -c %Y "$DEPLOY_LOCK" 2>/dev/null || echo 0) ))
  if [ "$lock_age" -lt 600 ]; then
    exit 0
  else
    rm -f "$DEPLOY_LOCK"
  fi
fi

# 2. Ensure Docker daemon & container exist
if ! docker inspect "$CONTAINER_NAME" >/dev/null 2>&1; then
  exit 0
fi

container_status="$(docker inspect --format '{{.State.Status}}' "$CONTAINER_NAME" 2>/dev/null || echo 'unknown')"
health_status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$CONTAINER_NAME" 2>/dev/null || echo 'none')"

# Respect startup grace window
if [ "$container_status" = "restarting" ] || [ "$health_status" = "starting" ]; then
  exit 0
fi

unhealthy_reason=""
immediate_restart=0

if [ "$container_status" != "running" ]; then
  unhealthy_reason="container_status=${container_status}"
  immediate_restart=1
elif [ "$health_status" = "unhealthy" ]; then
  unhealthy_reason="docker_health=unhealthy"
else
  # Active external HTTP probe catches frozen event loops & dead sockets immediately
  http_code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "$HEALTH_URL" 2>/dev/null || echo '000')"
  if [ "$http_code" != "200" ]; then
    unhealthy_reason="http_health=${http_code}"
  fi
fi

# 3. Healthy path -> reset consecutive failure count and exit
if [ -z "$unhealthy_reason" ]; then
  if [ -f "$FAIL_FILE" ] && [ "$(cat "$FAIL_FILE" 2>/dev/null || echo 0)" -gt 0 ]; then
    log "Recovered cleanly without restart."
  fi
  echo 0 > "$FAIL_FILE"
  exit 0
fi

# 4. Unhealthy path -> increment failure counter
fails=$(( $(cat "$FAIL_FILE" 2>/dev/null || echo 0) + 1 ))
echo "$fails" > "$FAIL_FILE"
log "Health probe failed (${fails}/${FAIL_THRESHOLD}): ${unhealthy_reason}"

if [ "$immediate_restart" -eq 0 ] && [ "$fails" -lt "$FAIL_THRESHOLD" ]; then
  exit 0
fi

# 5. Restart-storm circuit breaker (max N restarts per 15 minutes)
now_epoch="$(date +%s)"
cutoff_epoch=$(( now_epoch - 900 ))
recent_restarts=0
if [ -f "$RESTART_HISTORY_FILE" ]; then
  awk -v c="$cutoff_epoch" '$1 >= c' "$RESTART_HISTORY_FILE" > "${RESTART_HISTORY_FILE}.tmp" || true
  mv "${RESTART_HISTORY_FILE}.tmp" "$RESTART_HISTORY_FILE"
  recent_restarts=$(wc -l < "$RESTART_HISTORY_FILE" | tr -d ' ')
fi

if [ "$recent_restarts" -ge "$MAX_RESTARTS_15M" ]; then
  log "CRITICAL: Restart storm limit reached (${recent_restarts} restarts in 15m). Holding auto-restart."
  send_alert "[VandeTrack CRITICAL] Server unhealthy (${unhealthy_reason}) and hit restart-storm limit (${recent_restarts} restarts in 15m) on $(hostname). Manual check required!"
  exit 1
fi

echo "$now_epoch" >> "$RESTART_HISTORY_FILE"
echo 0 > "$FAIL_FILE"

# 6. Capture last logs before restart for post-mortem debugging
log "Triggering automatic restart of ${CONTAINER_NAME} (reason: ${unhealthy_reason})..."
{
  printf '\n===== PRE-RESTART LOGS (%s) reason=%s =====\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$unhealthy_reason"
  docker logs --tail 80 "$CONTAINER_NAME" 2>&1 || true
  printf '===== END PRE-RESTART LOGS =====\n'
} >> "$LOG_FILE"

if [ "$container_status" = "running" ]; then
  docker restart -t 10 "$CONTAINER_NAME" >/dev/null 2>&1 || true
else
  docker start "$CONTAINER_NAME" >/dev/null 2>&1 || true
fi

# 7. Verify recovery
recovered=0
deadline=$(( SECONDS + RECOVERY_WAIT_SEC ))
while [ "$SECONDS" -lt "$deadline" ]; do
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 4 "$HEALTH_URL" 2>/dev/null || echo '000')"
  if [ "$code" = "200" ]; then
    recovered=1
    break
  fi
  sleep 2
done

if [ "$recovered" -eq 1 ]; then
  log "AUTO-RESTART SUCCEEDED: ${CONTAINER_NAME} is HEALTHY again."
  send_alert "[VandeTrack AUTO-RESTART] Server on $(hostname) was dead/unhealthy (${unhealthy_reason}) and has been automatically restarted — now HEALTHY (200 OK)."
else
  log "AUTO-RESTART WARNING: ${CONTAINER_NAME} did not pass /api/health within ${RECOVERY_WAIT_SEC}s!"
  send_alert "[VandeTrack ALERT] Server on $(hostname) failed (${unhealthy_reason}), was auto-restarted, but /api/health is STILL failing after ${RECOVERY_WAIT_SEC}s! Check /var/log/vandetrack-restarts.log."
  exit 1
fi
