#!/usr/bin/env bash
set -euo pipefail

# Installs the systemd host-level auto-restart watchdog on Ubuntu/Debian VPS.
# Usage (as root on VPS):
#   bash /opt/vandetrack-portal/scripts/install-health-watchdog.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_SCRIPT="${SCRIPT_DIR}/vps-health-watchdog.sh"
DEST_SCRIPT="/usr/local/bin/vandetrack-health-watchdog.sh"

if [ ! -f "$SRC_SCRIPT" ]; then
  echo "ERROR: Missing ${SRC_SCRIPT}" >&2
  exit 1
fi

install -m 0755 "$SRC_SCRIPT" "$DEST_SCRIPT"

cat >/etc/systemd/system/vandetrack-watchdog.service <<'EOF'
[Unit]
Description=VandeTrack Health Check & Auto-Restart Watchdog
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart=/usr/local/bin/vandetrack-health-watchdog.sh
Nice=5
EOF

cat >/etc/systemd/system/vandetrack-watchdog.timer <<'EOF'
[Unit]
Description=Run VandeTrack Health Watchdog every 30 seconds

[Timer]
OnBootSec=45s
OnUnitActiveSec=30s
AccuracySec=5s
Persistent=true

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now vandetrack-watchdog.timer

echo "Installed and enabled vandetrack-watchdog.timer (checks every 30s)."
systemctl list-timers --no-pager vandetrack-watchdog.timer || true
