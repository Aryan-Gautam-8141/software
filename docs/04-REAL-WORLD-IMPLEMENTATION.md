# Real-World Implementation Guide — VandeTrack Cloud VPS (`87.232.72.155`)

> **Scope:** Read-only inspection of Cloudonfire VPS **service `#6268`** completed (no passwords/billing touched, no changes made on the server yet).

---

## Verified VPS Specs

- **Status:** `Active` / `Online` (`vt1.vps.com`, Yotta DC-2)
- **Public Static IPv4:** **`87.232.72.155`** *(no IPv6 displayed)*
- **OS:** **`Ubuntu 24.04.3 x86_64`**
- **Hardware:** **`2 vCPU`**, **`2 GB DDR4 RAM`**, **`30 GB NVMe`** (`~23.5 GB` free), `1 Gbps`, `2 TB` bandwidth
- **Panel Firewall:** `None` attached (`0` plans) — Ubuntu `ufw` controls incoming ports unless you attach a Virtualizor Firewall Plan later.

---

## Important Real-World Tuning Already Applied for 2 GB RAM

With only `2 GB RAM`, running TimescaleDB + Redis + Traccar (Java) + Next.js + Node API + Caddy with default settings will OOM-kill during build or startup. The deployment stack has already been tuned for this VPS:

- **[scripts/vps-setup.sh](../scripts/vps-setup.sh):** Auto-creates a **`2 GB /swapfile`** (`vm.swappiness=20`), installs Docker Engine + Compose if missing, and enables `ufw` allowing **only** `22`, `80`, `443`, `5170` (`AIS-140`), `5023` (`GT06`), and `5055` (`OsmAnd`).
- **[infra/docker-compose.yml](../infra/docker-compose.yml):** Added memory limits & caps:
  - `postgres`: `640m` / `shared_buffers=256MB`, `effective_cache_size=512MB`, `work_mem=4MB`, `max_connections=40`
  - `redis`: `160m` / `--maxmemory 128mb`
  - `traccar`: `512m` / `JAVA_TOOL_OPTIONS="-Xms128m -Xmx384m -XX:+UseSerialGC"`
  - `api`: `384m` / `--max-old-space-size=300`
  - `web`: `384m` / `--max-old-space-size=300`
  - `caddy`: `128m`
  - Also made `POSTGRES_PASSWORD` & `CORS_ORIGIN` mandatory, and wired all external `.env` keys (`OSRM_BASE_URL`, `NOMINATIM_BASE_URL`, `MSG91_*`, `WHATSAPP_*`, `TELEGRAM_*`, `RAZORPAY_*`, `EXOTEL_*`, `VAHAN_*`, `SARATHI_*`) into the `api` container.
- **[apps/web/Dockerfile](../apps/web/Dockerfile):** Set `NODE_OPTIONS=--max-old-space-size=1024` for the Next.js production build (safe with the 2 GB swap).

> [!WARNING]
> **Capacity Note:** `2 GB RAM` / `30 GB NVMe` is solid for **initial production launch & pilot fleets (~50–200 trackers)**. Do **not** run self-hosted India OSRM or video/dashcam storage on this box — upgrade to `Plus` (`4 GB`) or `Pro` (`8 GB`) as fleet count grows.

---

## Exact Steps to Go Live on `87.232.72.155`

### 1. Point DNS A Records (for Automatic HTTPS/WSS via Caddy)
- `app.<your-domain>` → `87.232.72.155`
- `api.<your-domain>` → `87.232.72.155`

### 2. SSH into the VPS *(do NOT paste your root password in chat)*
```bash
ssh root@87.232.72.155
```

### 3. Upload / Clone Repo & Run Bootstrap
```bash
git clone <YOUR_GITHUB_REPO_URL> /opt/vandetrack
cd /opt/vandetrack
bash scripts/vps-setup.sh
```

### 4. Configure Production Secrets
```bash
cp .env.example .env

# Generate strong random secrets:
openssl rand -hex 32   # use for JWT_SECRET
openssl rand -hex 24   # use for TRACCAR_WEBHOOK_SECRET
openssl rand -hex 20   # use for POSTGRES_PASSWORD

nano .env
# Set:
#   DOMAIN=<your-domain>
#   CORS_ORIGIN=https://app.<your-domain>
#   NEXT_PUBLIC_API_URL=https://api.<your-domain>
#   NEXT_PUBLIC_WS_URL=https://api.<your-domain>
#   ADMIN_PASSWORD=<strong-password>
#   JWT_SECRET=<generated>
#   POSTGRES_PASSWORD=<generated>
#   TRACCAR_WEBHOOK_SECRET=<generated>
#   ENABLE_SIMULATOR=false

nano infra/traccar/traccar.xml
# Replace CHANGE_ME_DB_PASSWORD and CHANGE_ME_WEBHOOK_SECRET to match .env
```

### 5. Launch Stack (with Safety Guard)
```bash
bash scripts/deploy-vps.sh
```

### 6. Point Physical GPS Trackers
- **AIS-140 / VandeTrack VT-140:** `IP1:87.232.72.155:5170`
- **Concox / GT06 / Wetrack:** `SERVER,1,87.232.72.155,5023,0#`

> [!NOTE]
> After Traccar starts, generate a Traccar API token and set `TRACCAR_API_TOKEN` in `.env` so remote Immobilizer commands can be sent via Traccar.

---

## Go-Live Rollout Checklist

- [ ] Confirm domain (`vandetrack.com` DNS access) pointing to `87.232.72.155` (or configure temporary IP-only access first if DNS is not ready yet)
- [ ] Run `bash scripts/vps-setup.sh` (swap + Docker + UFW)
- [ ] Fill production secrets in `.env` and [infra/traccar/traccar.xml](../infra/traccar/traccar.xml) (`ENABLE_SIMULATOR=false`)
- [ ] Run `bash scripts/deploy-vps.sh` and confirm all 6 containers are healthy
- [ ] Check `GET /api/ops/preflight` shows `productionReady: true`
- [ ] Generate `TRACCAR_API_TOKEN` and add to `.env`
- [ ] Point first physical `AIS-140` (`:5170`) and `GT06` (`:5023`) units and confirm live telemetry
- [ ] Build HTTPS release-signed `VandeTrack.apk` (`CAP_SERVER_SCHEME=https`, `CAP_ALLOW_CLEARTEXT=false`) with FCM push notifications

---

## Open Decision — Resolved

Confirmed: deploying with **`vandetrack.com`** (`app.vandetrack.com` and `api.vandetrack.com`) pointing to **`87.232.72.155`**. [infra/Caddyfile](../infra/Caddyfile) is already configured for both subdomains.

---

## Cloudflare DNS Setup for `vandetrack.com` (Live Verified)

### Current Live DNS Status (Checked 2026-12-25)
- **`vandetrack.com`** is managed on **Cloudflare** (`sima.ns.cloudflare.com`, `michael.ns.cloudflare.com`) and currently points to Cloudflare proxy IPs (`104.21.85.165`, `172.67.207.166`) — **leave the root `@` record untouched** so your main website stays live.
- **`app.vandetrack.com`** — does **not** exist yet.
- **`api.vandetrack.com`** — does **not** exist yet.

### 1. Add These Records in Cloudflare → DNS → Records

| Type | Name | IPv4 Address | Proxy Status | Why |
| :--- | :--- | :--- | :--- | :--- |
| `A` | `app` | `87.232.72.155` | **DNS only** (grey cloud) | Lets Caddy issue Let's Encrypt TLS cleanly for the Web App |
| `A` | `api` | `87.232.72.155` | **DNS only** (grey cloud) | Lets Caddy issue TLS and handles REST + WebSocket (`wss://`) |
| `A` | `gps` *(optional)* | `87.232.72.155` | **DNS only** (grey cloud — **mandatory**) | Cloudflare proxy blocks raw TCP `5170`/`5023`; a `gps` hostname lets you swap VPS IPs later without reconfiguring every tracker |

*(If you turn on Cloudflare orange cloud for `app` / `api` later, set Cloudflare SSL/TLS mode to **Full (strict)** — never turn proxy on for `gps`.)*

### 2. Verify DNS Propagation
```powershell
Resolve-DnsName app.vandetrack.com -Type A
Resolve-DnsName api.vandetrack.com -Type A
```
Both should return `87.232.72.155`.

### 3. Production `.env` Values for `vandetrack.com`
On the VPS (`/opt/vandetrack/.env`), set these domain fields alongside your newly generated secrets (`JWT_SECRET`, `POSTGRES_PASSWORD`, `TRACCAR_WEBHOOK_SECRET`, `ADMIN_PASSWORD`):
```env
DOMAIN=vandetrack.com
NODE_ENV=production
ENABLE_SIMULATOR=false
TRACCAR_ENABLED=true
CORS_ORIGIN=https://app.vandetrack.com
NEXT_PUBLIC_API_URL=https://api.vandetrack.com
NEXT_PUBLIC_WS_URL=https://api.vandetrack.com
```
Also update the two `CHANGE_ME_*` entries in [infra/traccar/traccar.xml](../infra/traccar/traccar.xml) to match `.env`, then run `bash scripts/vps-setup.sh` and `bash scripts/deploy-vps.sh`.

### 4. Production URLs After Deploy
- **Web Portal:** `https://app.vandetrack.com`
- **API & WebSocket:** `https://api.vandetrack.com` (`/api/health`)
- **AIS-140 / VT-140 Trackers:** `IP1:87.232.72.155:5170` *(or `gps.vandetrack.com:5170`)*
- **GT06 / Concox Trackers:** `SERVER,1,87.232.72.155,5023,0#` *(or `gps.vandetrack.com,5023`)*

---

## Simple Step-by-Step Explanation

### What We Are Doing
Your main website (`vandetrack.com`) is already working on Cloudflare. We are leaving that completely untouched.

We just want to add **3 new addresses** that point to your new Cloudonfire server (**`87.232.72.155`**):
1. **`app.vandetrack.com`** — where you and your customers open the tracking dashboard.
2. **`api.vandetrack.com`** — the backend engine that powers the website and mobile app.
3. **`gps.vandetrack.com`** *(optional)* — where physical GPS devices inside vehicles send their location.

### What You Need to Do (Takes 2 Minutes)
1. Log in to **Cloudflare** → open **`vandetrack.com`** → click **DNS** → **Records**.
2. Click **Add record** three times and enter:
   - **Record 1:** Type = `A` | Name = `app` | IPv4 = `87.232.72.155` | **Cloud = Grey (DNS only)**
   - **Record 2:** Type = `A` | Name = `api` | IPv4 = `87.232.72.155` | **Cloud = Grey (DNS only)**
   - **Record 3** *(optional)*: Type = `A` | Name = `gps` | IPv4 = `87.232.72.155` | **Cloud = Grey (DNS only)**
3. Click **Save** on each.

> **Why keep the cloud Grey (not Orange)?**
> - For `app` and `api`: it lets our server create free HTTPS padlock certificates automatically on the first try.
> - For `gps`: Cloudflare's orange cloud **blocks raw GPS tracker data** (ports `5170` and `5023`). Keeping it grey lets trackers connect directly.

### What Happens After That
1. **Wait 1–2 minutes** for the new names to start working.
2. **Start the software on your VPS** (`87.232.72.155`): set your secret passwords in the `.env` file, then run the two setup scripts (`vps-setup.sh` and `deploy-vps.sh`).
3. **Open your live app:** Go to `https://app.vandetrack.com` (it will have the secure `https://` lock automatically).
4. **Connect your real GPS trackers:** Send them the server address `87.232.72.155` (or `gps.vandetrack.com`) with port `5170` (AIS-140) or `5023` (GT06).
