#!/usr/bin/env bash
set -euo pipefail

# VandeTrack Automated Free HTTPS (Let's Encrypt via Caddy) Setup for Ubuntu/Debian VPS
# Usage (as root on VPS):
#   bash /opt/vandetrack-portal/scripts/setup-https-caddy.sh portal.yourdomain.com admin@yourdomain.com
# Optional flags:
#   --skip-dns-check   Proceed even if DNS A record does not directly match VPS IP (e.g. Cloudflare proxy)
#   --lock-port-3000   Block direct public TCP 3000 via UFW after HTTPS works (keeps 127.0.0.1:3000 for Caddy)

DOMAIN=""
EMAIL=""
SKIP_DNS_CHECK=0
LOCK_PORT_3000=0

for arg in "$@"; do
  case "$arg" in
    --skip-dns-check) SKIP_DNS_CHECK=1 ;;
    --lock-port-3000) LOCK_PORT_3000=1 ;;
    -*)
      echo "Unknown flag: $arg" >&2
      exit 2
      ;;
    *)
      if [ -z "$DOMAIN" ]; then
        DOMAIN="$arg"
      elif [ -z "$EMAIL" ]; then
        EMAIL="$arg"
      fi
      ;;
  esac
done

if [ -z "$DOMAIN" ]; then
  echo "Usage: bash $0 <domain> [email] [--skip-dns-check] [--lock-port-3000]" >&2
  echo "Example: bash $0 track.vandetrack.in admin@vandetrack.in" >&2
  exit 1
fi

if ! printf '%s' "$DOMAIN" | grep -Eq '^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$'; then
  echo "ERROR: Invalid domain format: $DOMAIN" >&2
  exit 1
fi

log() {
  printf '[%s] [https-setup] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

# 1. Pre-flight DNS A-record check so Let's Encrypt HTTP-01 challenge succeeds cleanly
if [ "$SKIP_DNS_CHECK" -eq 0 ]; then
  VPS_IP="$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"
  DNS_IP="$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk '{print $1; exit}' || true)"
  if [ -z "$DNS_IP" ]; then
    echo "ERROR: Domain $DOMAIN does not resolve to any IPv4 address yet." >&2
    echo "Create an A record: $DOMAIN -> $VPS_IP (DNS-only / grey cloud), wait 1-5 min, and re-run." >&2
    exit 1
  fi
  if [ -n "$VPS_IP" ] && [ "$DNS_IP" != "$VPS_IP" ]; then
    echo "WARNING: $DOMAIN resolves to $DNS_IP, while this VPS public IP is $VPS_IP." >&2
    echo "If using Cloudflare orange-cloud proxy, re-run with --skip-dns-check; otherwise fix DNS A record first." >&2
    exit 1
  fi
  log "DNS verified: $DOMAIN -> $DNS_IP"
fi

# 2. Install official Caddy package if not already installed
if ! command -v caddy >/dev/null 2>&1; then
  log "Installing Caddy (automatic Let's Encrypt SSL + HTTP/2 + HTTP/3)..."
  apt-get update -y
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg --yes
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

# 3. Open ports 80 & 443 in UFW if UFW is active (GPS TCP ports 5023..9999 remain untouched)
if command -v ufw >/dev/null 2>&1 && ufw status | grep -qi "Status: active"; then
  log "Allowing 80/tcp and 443/tcp (and 443/udp for HTTP/3) in UFW..."
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw allow 443/udp >/dev/null
fi

# 4. Write clean /etc/caddy/Caddyfile
# Note: Caddy does NOT re-compress responses so Node's zero-CPU pre-compressed .br/.gz static files
# and fast quality-4 dynamic Brotli JSON pass straight through cleanly.
log "Writing /etc/caddy/Caddyfile for https://${DOMAIN}..."
{
  if [ -n "$EMAIL" ]; then
    printf '{\n\temail %s\n}\n\n' "$EMAIL"
  fi
  cat <<EOF
${DOMAIN} {
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
		-Server
	}

	# Unbuffered SSE stream for real-time GPS vehicle updates & instant feature flags
	handle /api/stream {
		reverse_proxy 127.0.0.1:3000 {
			flush_interval -1
			header_up X-Real-IP {remote_host}
		}
	}

	# All API & pre-compressed static web traffic
	handle {
		reverse_proxy 127.0.0.1:3000 {
			header_up X-Real-IP {remote_host}
		}
	}
}
EOF
} >/etc/caddy/Caddyfile

caddy validate --config /etc/caddy/Caddyfile
systemctl enable --now caddy
systemctl reload caddy

# 5. Update PUBLIC_HOST & WEB_URL in /opt/vandetrack.env if present
ENV_FILE="/opt/vandetrack.env"
if [ -f "$ENV_FILE" ]; then
  if grep -q '^PUBLIC_HOST=' "$ENV_FILE"; then
    sed -i "s|^PUBLIC_HOST=.*|PUBLIC_HOST=${DOMAIN}|" "$ENV_FILE"
  else
    echo "PUBLIC_HOST=${DOMAIN}" >> "$ENV_FILE"
  fi
  if grep -q '^WEB_URL=' "$ENV_FILE"; then
    sed -i "s|^WEB_URL=.*|WEB_URL=https://${DOMAIN}|" "$ENV_FILE"
  else
    echo "WEB_URL=https://${DOMAIN}" >> "$ENV_FILE"
  fi
  log "Updated PUBLIC_HOST and WEB_URL in ${ENV_FILE}."
fi

# 6. Verify live HTTPS + Brotli end-to-end
log "Waiting for Let's Encrypt certificate & verifying https://${DOMAIN}/api/health ..."
ok=0
for _ in $(seq 1 20); do
  if curl -fsS --max-time 6 "https://${DOMAIN}/api/health" >/dev/null 2>&1; then
    ok=1
    break
  fi
  sleep 2
done

if [ "$ok" -eq 1 ]; then
  log "SUCCESS: https://${DOMAIN} is live with automatic Let's Encrypt SSL + Brotli!"
  if [ "$LOCK_PORT_3000" -eq 1 ] && command -v ufw >/dev/null 2>&1 && ufw status | grep -qi "Status: active"; then
    ufw delete allow 3000/tcp >/dev/null 2>&1 || true
    log "Closed direct public port 3000/tcp in UFW (all web traffic now flows over HTTPS :443)."
  fi
else
  log "WARNING: Caddy started, but https://${DOMAIN}/api/health did not respond yet. Check: journalctl -u caddy -n 40"
  exit 1
fi
