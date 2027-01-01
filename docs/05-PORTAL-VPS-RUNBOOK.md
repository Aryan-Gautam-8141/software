> **Reference copy imported 2026-12-30** from `devrana778410-arch/vandetrack-portal@5844f37` (live monolith prototype) during the portal → software transfer. Portal-specific paths (`/opt/vandetrack-portal`, SQLite, single-container ports) differ from this repo's compose stack in `infra/` — treat as operational knowledge to adapt, not drop-in commands. Integration plan: `docs/07-PORTAL-TO-SOFTWARE-INTEGRATION.md`.

# VandeTrack VPS Deployment & VNC/Console Runbook

Operational guide for deploying updates safely on an Ubuntu 24.04 KVM VPS and fixing QEMU/noVNC keyboard & `tty1` console freezes.

---

## 1. QEMU / noVNC Stuck `^R`, Unresponsive Keyboard, & VPS Freeze (`systemd` `iterate_tty_write`)

### Symptoms
- VNC `tty1` login prompt prints `^R` (`Ctrl+R`) or stops accepting characters.
- `Clipboard → Paste` inside noVNC does nothing at `vt1 login:`.
- SSH logins hang at `Connection timed out during banner exchange`, `docker ps` / `docker start` hang waiting on `/var/run/docker.sock`, and zombies pile up under `PPID = 1` (`systemd`, e.g., `(sd-sync)`).
- `cat /proc/1/stack` shows `systemd` blocked in `iterate_tty_write` / `redirected_tty_write`, and `dmesg` shows:
  `workqueue: drm_fb_helper_damage_work hogged CPU for >10000us ...`

### Why It Happens
1. **`Clipboard → Paste` doesn't type on `tty1`:** A raw Linux framebuffer console (`tty1`) has no X11/desktop or `spice-vdagent`, so VNC `ClientCutText` is ignored — and keeping the Clipboard drawer open steals focus from `<canvas>`.
2. **Stuck `Ctrl` (`^R`) + `Ctrl+S` (`IXON`) pause:** If the browser loses focus during a shortcut (e.g., `Ctrl+R`, `Ctrl+T`, `Ctrl+V`) or inside an embedded IDE webview popup, QEMU misses the `Ctrl` key-up scancode. Subsequent `r` → `^R` and `s` → `^S` (`XOFF`), which pauses `/dev/tty1` output because `agetty` defaults to `ixon`. When `PID 1` (`systemd`) writes to `/dev/console`, `systemd` deadlocks inside `iterate_tty_write`, stalling cgroups, Docker, and SSH.
3. **`bochs` 1280×800 DRM framebuffer CPU stalls:** Ubuntu 24.04 KVM loads the `bochs` DRM driver (`1280×800`), causing `drm_fb_helper_damage_work` CPU hogging and horizontal clipping in noVNC.

### Immediate Recovery (If VNC Has `^R` / Stuck Ctrl)
- **Unstick noVNC modifiers:** Close the Clipboard drawer, click inside the black VNC screen, tap **Left Ctrl**, **Right Ctrl**, **Left Alt**, and **Right Alt** once each, press **`Ctrl + Q`** (clears `Ctrl+S` XOFF pause) and **`Ctrl + Esc`**, and toggle **Extra Keys → `Ctrl`** ON then OFF once.
- **Reliable VNC Clients:** Use **normal Chrome/Edge** for noVNC (avoid embedded IDE webview popups that swallow raw `<canvas>` key events) with **Settings → Scaling Mode: Local Scaling**, or connect directly to the hypervisor VNC endpoint using a native desktop client (**TigerVNC / TightVNC / RealVNC**).
- **If `PID 1` (`systemd`) is already stuck in `iterate_tty_write`:** Check `cat /proc/1/stack && sync` over an existing SSH session, then restart the VPS from your cloud control panel (`reboot` over SSH may hang waiting on `PID 1`).

### Permanent Guest Fix (Run Once per Ubuntu 24.04 KVM VPS)
Run [scripts/fix-ubuntu-vnc-tty1.sh](../scripts/fix-ubuntu-vnc-tty1.sh) as root on the VPS:

```bash
bash /opt/vandetrack-portal/scripts/fix-ubuntu-vnc-tty1.sh
reboot
```

This applies four safeguards:
1. Sets `ShowStatus=no` and `LogTarget=journal` in `/etc/systemd/system.conf.d/no-console.conf` so `PID 1` never writes blocking output to `/dev/console`.
2. Adds `/etc/systemd/system/getty@tty1.service.d/no-ixon.conf` (`ExecStartPost` `sleep 3; stty -F /dev/tty1 -ixon -ixoff`) and `/etc/profile.d/99-no-ixon.sh` so `Ctrl+S` flow control cannot freeze `tty1`.
3. Adds `nomodeset systemd.show_status=false` to `GRUB_CMDLINE_LINUX_DEFAULT` in `/etc/default/grub` and runs `update-grub` so `bochs` DRM is replaced by lightweight VGA text mode (`80×25`).

Verify after reboot:
```bash
cat /proc/cmdline
lsmod | grep -E 'drm|bochs|fb'
stty -F /dev/tty1 -a | grep -oE '(-)?ixon|(-)?ixoff'
```
Expected: `nomodeset systemd.show_status=false` present, `bochs` absent, and `-ixon -ixoff` active.

---

## 2. Production Docker Deployment & Safe Update Workflow

Keep runtime secrets outside Git in `/opt/vandetrack.env` (`chmod 600`) and keep persistent SQLite storage in Docker volume `vandetrack_data` mounted to `/app/data`.

### First-Time Setup on VPS
```bash
git clone <YOUR_REPO_URL> /opt/vandetrack-portal
cd /opt/vandetrack-portal
docker build -t vandetrack:latest .
docker run -d --name vandetrack --restart unless-stopped \
  --env-file /opt/vandetrack.env \
  -v vandetrack_data:/app/data \
  -p 3000:3000 \
  -p 5023:5023 -p 8501:8501 -p 8505:8505 \
  -p 8600-8605:8600-8605 -p 8611:8611 \
  -p 8787:8787 -p 8800:8800 \
  -p 9031-9032:9031-9032 -p 9999:9999 \
  vandetrack:latest
```

### Updating Live Code Without Losing SQLite Data
1. Pull latest `main` first (if Git prompts for PAT/credentials, finish `git pull` before pasting build commands):
   ```bash
   cd /opt/vandetrack-portal && git pull origin main
   ```
2. Build new image while the old container keeps serving GPS traffic, back up `vandetrack_data`, and swap containers:
   ```bash
   cd /opt/vandetrack-portal && docker build -t vandetrack:latest .
   docker stop vandetrack
   mkdir -p /opt/backups
   cp -a /var/lib/docker/volumes/vandetrack_data/_data /opt/backups/vandetrack_data_$(date +%F_%H%M%S)
   docker rm vandetrack
   docker run -d --name vandetrack --restart unless-stopped \
     --env-file /opt/vandetrack.env \
     -v vandetrack_data:/app/data \
     -p 3000:3000 \
     -p 5023:5023 -p 8501:8501 -p 8505:8505 \
     -p 8600-8605:8600-8605 -p 8611:8611 \
     -p 8787:8787 -p 8800:8800 \
     -p 9031-9032:9031-9032 -p 9999:9999 \
     vandetrack:latest
   sleep 5 && docker logs -n 25 vandetrack
   ```

---

## 3. Quick Live Telemetry & Database Diagnostics

```bash
docker ps -a && docker logs -n 30 vandetrack
cat <<'EOF' | docker exec -i vandetrack node --input-type=module -
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('/app/data/vandetrack.db');
console.log('VEHICLES:', db.prepare('SELECT vehicle_no,device_imei,device_type,state,ignition,speed,today_km,last_updated FROM vehicles WHERE deleted=0').all());
console.log('COUNTS:', db.prepare('SELECT vehicle_no,COUNT(*) cnt,MAX(packet_time) max_pt,MAX(received_at) max_rx FROM telemetry_packets GROUP BY vehicle_no').all());
EOF
```

---

## 4. Automated Rollback Deployment, Structured Logs, OpenTelemetry & p95 Latency

### Safe Health-Gated Deploy with Automatic Rollback
Use [scripts/deploy-with-rollback.sh](../scripts/deploy-with-rollback.sh) instead of manual `docker rm`/`run`:

```bash
# Full automated deploy (builds candidate while live, runs unit + integration tests inside candidate,
# backs up SQLite, swaps container, verifies /api/health + 15 GPS ports + p95 latency, auto-rolls back on failure)
bash /opt/vandetrack-portal/scripts/deploy-with-rollback.sh

# Dry-run prerequisite & health check without restarting
bash /opt/vandetrack-portal/scripts/deploy-with-rollback.sh --dry-run

# Instant manual rollback to vandetrack:previous
bash /opt/vandetrack-portal/scripts/deploy-with-rollback.sh --rollback
```

### Observability Endpoints & Environment Variables
- `GET /api/health` *(public, used by Docker `HEALTHCHECK` and rollback gate)* — checks SQLite connectivity, all 15 GPS TCP ports, RSS memory, and rolling `p50`/`p95`/`p99` API latency.
- `GET /api/observability` *(authenticated)* — returns per-route `p50`/`p95`/`p99` latency breakdown, slow requests (`> SLOW_API_MS`), recent OpenTelemetry spans (`http.request`, `gps.tcp.packet`, `gps.tcp.command`), and buffered structured logs (also surfaced live in **Settings → GPS Server & Ports**).
- `GET /api/metrics` *(authenticated)* — Prometheus text exposition metrics (`vandetrack_http_request_duration_ms{quantile="0.5|0.95|0.99"}`, `vandetrack_gps_ports_listening`, `vandetrack_gps_active_sockets`, `vandetrack_gps_packets_parsed_total`, `vandetrack_process_rss_bytes`).
- **Structured JSON logs:** Every log line on stdout/stderr includes `ts`, `level`, `service`, `msg`, and active OpenTelemetry `traceId`/`spanId` (secrets redacted automatically). Configure via `LOG_LEVEL`, `LOG_FORMAT=json|pretty`, `SLOW_API_MS=250`, `P95_WARN_MS=500`.
- **Optional OTLP Trace Export:** Set `OTEL_EXPORTER_OTLP_ENDPOINT` (e.g. `http://127.0.0.1:4318/v1/traces`) and optional `OTEL_EXPORTER_OTLP_HEADERS` in `/opt/vandetrack.env` to stream spans to Grafana Tempo, Jaeger, SigNoz, or Honeycomb.
- **Private Maintenance & Ops Portal (`127.0.0.1:3001`):** Completely isolated from the public customer site (`:3000`). Set `OPS_USERNAME`, `OPS_PASSWORD`, and `OPS_SESSION_SECRET` in `/opt/vandetrack.env`. All internal tools (GPS TCP ports & raw packets, Feature Flags & Kill Switches, Error Tracking Inbox, API p95 Latency, OpenTelemetry Traces, Structured Logs, and Prometheus `/ops-api/metrics`) live exclusively here. Open from your laptop with:
  ```powershell
  .\scripts\open-ops-tunnel.ps1
  # Then open http://127.0.0.1:3001
  ```
- **Proactive Error Tracking Alerts:** Frontend crashes (write-only `POST /api/errors/report`), backend API `5xx`, Node uncaught exceptions, and GPS TCP errors are deduplicated in SQLite (`error_issues` / `error_events`) and inspected in the Private Maintenance Portal (`127.0.0.1:3001`). To get instant mobile/chat alerts on new issues, regressions, and spikes, set any of these in `/opt/vandetrack.env`:
  - Telegram Bot: `ERROR_TELEGRAM_BOT_TOKEN` and `ERROR_TELEGRAM_CHAT_ID`
  - Slack / Discord / Custom Webhook: `ERROR_ALERT_WEBHOOK_URL`
  - Sentry Forwarding: `SENTRY_DSN`
  - Alert cooldown seconds: `ERROR_ALERT_COOLDOWN_SEC=900`
- **Feature Flags & Instant Kill Switches:** Manage live toggles, percentage rollouts, and per-user allowlists in the Private Maintenance Portal (`127.0.0.1:3001`). Changes push live over SSE to all connected customer browsers without reload. For emergency server-side kill-switches in `/opt/vandetrack.env`, set `FF_<FLAG_KEY>=0` (e.g. `FF_TWO_WAY_TCP_COMMANDS=0`) or `FEATURE_FLAGS_DISABLED=smooth_marker_glide,live_sse_stream`.
- **Self-Healing Health Checks & Auto-Restart (3 Layers):**
  1. **Liveness & Readiness Probes:** `GET /api/health/live` (fast liveness) and `GET /api/health` (verifies SQLite, all 15 GPS TCP ports, private Ops server, and event-loop responsiveness). Docker runs `HEALTHCHECK` every 15s (`--retries=3`, 4s abort timeout).
  2. **In-Process Self-Healing Watchdog (`server/obs/healthWatchdog.js`):** Checks every 20s; if 3 consecutive checks fail (60s), logs a fatal error, sends an alert, checkpoints SQLite WAL, and exits with code `1` so Docker `--restart unless-stopped` immediately spawns a clean replacement.
  3. **Host-Level Systemd Watchdog (`vandetrack-watchdog.timer`):** Catches even a 100% frozen Node process where Docker standalone doesn't auto-restart an `unhealthy` container. Runs `scripts/vps-health-watchdog.sh` every 30s, saves pre-restart container logs to `/var/log/vandetrack-restarts.log`, restarts `vandetrack` (respecting `/run/vandetrack-deploy.lock` and a 5-restarts/15m storm guard), verifies recovery, and alerts via Telegram/Webhook. Auto-installed by `scripts/deploy-with-rollback.sh` or manually with:
     ```bash
     bash /opt/vandetrack-portal/scripts/install-health-watchdog.sh
     systemctl status vandetrack-watchdog.timer
     ```
- **Pre-Compressed Brotli (`.br`) & Gzip (`.gz`) + Automatic HTTPS (SSL):**
  - `npm run build` automatically pre-compresses all static JS/CSS/HTML/SVG assets in `dist/` and `dist-ops/` at max quality (Brotli q11 + Gzip level 9) via `scripts/precompress-assets.mjs` for **0% runtime CPU static serving**. Dynamic API JSON uses fast Brotli q4 (when client sends `Accept-Encoding: br` over HTTPS/`localhost`) with automatic gzip fallback over plain HTTP, while never compressing SSE `/api/stream`.
  - To attach your domain with free auto-renewing Let's Encrypt SSL (HTTP/2 + HTTP/3 + full browser Brotli + `Secure` cookies), point your domain's DNS `A` record to `87.232.72.155` and run on the VPS:
    ```bash
    bash /opt/vandetrack-portal/scripts/setup-https-caddy.sh track.yourdomain.com admin@yourdomain.com
    ```
    All 15 GPS TCP ports (`5023–9999`) continue running directly on raw TCP, and the private Ops portal remains strictly on `127.0.0.1:3001`.
- **New UI (`incoming-ui/`) Wiring Contract:** Whenever the staged UI in `incoming-ui/` is activated, follow [`docs/NEW_UI_INTEGRATION_CHECKLIST.md`](./NEW_UI_INTEGRATION_CHECKLIST.md) (including the `new_ui_rollout` canary flag and strict `:3000` vs `:3001` isolation).
