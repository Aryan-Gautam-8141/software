#!/usr/bin/env bash
# =====================================================================
# VandeTrack Cloud VPS Firewall, Swap & Docker Bootstrap (Ubuntu 24.04)
# Tuned for 2 GB RAM NVMe VPS (creates 2 GB swapfile automatically if low RAM).
# Opens ONLY HTTPS/HTTP (Caddy) + AIS-140 (5170) + GT06 (5023) + OsmAnd (5055).
# Postgres (5432), Redis (6379), Traccar UI (8082) stay INTERNAL only.
# =====================================================================
set -euo pipefail

echo "[VandeTrack VPS] Checking RAM & swap..."
TOTAL_SWAP_MB=$(free -m | awk '/Swap:/ {print $2}')
if [[ "${TOTAL_SWAP_MB:-0}" -lt 1500 ]]; then
  echo "[VandeTrack VPS] Creating 2 GB /swapfile for safe Docker builds on 2 GB RAM VPS..."
  if [[ ! -f /swapfile ]]; then
    sudo fallocate -l 2G /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count=2048
    sudo chmod 600 /swapfile
    sudo mkswap /swapfile
  fi
  sudo swapon /swapfile || true
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  fi
  sudo sysctl -w vm.swappiness=20 >/dev/null || true
  echo "vm.swappiness=20" | sudo tee /etc/sysctl.d/99-vandetrack.conf >/dev/null
fi
free -h

if ! command -v docker >/dev/null 2>&1; then
  echo "[VandeTrack VPS] Installing Docker Engine & Compose plugin..."
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
fi

echo "[VandeTrack VPS] Configuring UFW firewall rules..."
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp     # Caddy HTTP -> HTTPS redirect / ACME challenge
sudo ufw allow 443/tcp    # Caddy HTTPS + WSS (app & api)
sudo ufw allow 5170/tcp   # AIS-140 / VandeTrack VT-140 / NavIC (Traccar 'its')
sudo ufw allow 5023/tcp   # Concox / GT06 / Wetrack
sudo ufw allow 5055/tcp   # OsmAnd HTTP fallback
sudo ufw --force enable
sudo ufw status verbose

echo ""
echo "[VandeTrack VPS] Bootstrap ready!"
echo "Next steps:"
echo "  1. Copy .env.example -> .env and set strong JWT_SECRET, ADMIN_PASSWORD, POSTGRES_PASSWORD, TRACCAR_WEBHOOK_SECRET, DOMAIN, CORS_ORIGIN."
echo "  2. Update CHANGE_ME_DB_PASSWORD and CHANGE_ME_WEBHOOK_SECRET inside infra/traccar/traccar.xml to match .env."
echo "  3. Point DNS A records for app.<DOMAIN> and api.<DOMAIN> to this VPS public IPv4."
echo "  4. Run: bash scripts/deploy-vps.sh"
echo "  5. Configure trackers:"
echo "       AIS-140 / VT-140 : IP1:<VPS_PUBLIC_IP>:5170"
echo "       Concox / GT06    : SERVER,1,<VPS_PUBLIC_IP>,5023,0#"
echo "NOTE: If you later attach a Virtualizor Firewall Plan, allow TCP 22, 80, 443, 5170, 5023, 5055 there too."
