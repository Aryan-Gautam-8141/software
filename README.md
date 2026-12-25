# VandeTrack — GPS Tracking, Fleet, Reseller & AIS-140 Platform

Authentic **VandeTrack** (`vandetrack.com`, DDR Technologies Solutions) theme (`#0e7a3d` Emerald Green + `#f2790d` Saffron Orange + `Manrope` / `Space Grotesk` / `Noto Sans Devanagari` + Dark Mode).

## Supported GPS Hardware Protocols
- **AIS-140 / VandeTrack VT-140 / NavIC (Primary):** `TCP 5170` (`$LGN`, `$HEL`, `$PVT`, `$NMP`, `$EPB` + `$GPRMC`/`$GNRMC`, `DDMM.MMMM` parsing, XOR checksum verification, live `L` vs buffered `H` playback routing, dual-IP RTO forwarding)
  - Tracker config: `IP1:<PUBLIC_IP_OR_DOMAIN>:5170`
- **Concox / GT06 / Wetrack:** `TCP 5023` (`0x7878` & `0x7979` stream framing, incoming CRC-ITU verification, exact serial ACK echoing, `0x01` login, `0x13`/`0x23` heartbeat, `0x12`/`0x22`/`0x16`/`0x26` location & alarms, `0x80` relay immobilizer command)
  - Tracker SMS: `SERVER,1,<PUBLIC_IP_OR_DOMAIN>,5023,0#`

## Architecture
- `apps/web` — **Next.js 15 + React 19 + Tailwind CSS + Leaflet + Recharts + Socket.IO + Capacitor 7 Android APK** (`apps/web/android`).
- `apps/api` — **Node.js + TypeScript + Express + Socket.IO + Unified Telemetry Pipeline + Direct AIS-140/GT06 TCP Listeners + Traccar v6 Client + Atomic JSON Disk Persistence** (`apps/api/data/vandetrack-store.json` when `DATABASE_URL` is unset; PostgreSQL/TimescaleDB/PostGIS with RLS when `DATABASE_URL` is set).
- `infra/` — Production Docker Compose (`TimescaleDB + PostGIS`, `Redis`, `Traccar v6`, `API`, `Web`, `Caddy 2 HTTPS/WSS`), `infra/Caddyfile`, `infra/traccar/traccar.xml` (`its.port=5170`, `gt06.port=5023`, `forward.type=json`), and `infra/db/001_schema.sql` with recursive tenant RLS policies.

## Quick Start (Local)
```powershell
# 1. Install dependencies
npm install

# 2. Terminal 1 — Start API + AIS-140/GT06 TCP Listeners (http://localhost:4000)
#    Demo highway simulator is OFF by default. To enable demo movement, set ENABLE_SIMULATOR=true.
npm run dev:api

# 3. Terminal 2 — Start VandeTrack Web App
npm run dev:web
```
Default local admin login (override via `.env`):
- **Email:** `admin@vandetrack.com`
- **Password:** `admin123`
- **Safety PIN (immobilizer):** `1234`

## Automated Regression Tests
```powershell
npm run build --workspace=@vandetrack/api
node --test apps/api/dist/__tests__/regression.test.js
```

## Android APK (`e:\SOFTWARE\VandeTrack.apk`)
Built with **Capacitor 7 + Next.js static export + JDK 17 + Android SDK API 35**.
- Rebuild anytime: `npm run build:apk` (runs `scripts/build-apk.ps1`)
- Inside APK: **More → App Server Connection** (point to your VPS `https://api.vandetrack.com` or LAN IP `:4000`).

## Cloud VPS Deployment (Docker + Caddy HTTPS + Traccar v6)
1. Provision an Ubuntu 22.04/24.04 VPS with a **Static Public IPv4**.
2. Point DNS `A` records for `app.<DOMAIN>` and `api.<DOMAIN>` to the VPS IP.
3. Run `bash scripts/vps-setup.sh` to open only `22, 80, 443, 5170, 5023, 5055/tcp` (`postgres`, `redis`, and Traccar UI stay internal).
4. Copy `.env.example` to `.env`, set strong secrets, update `CHANGE_ME_*` in `infra/traccar/traccar.xml`.
5. Run:
   ```bash
   docker compose -f infra/docker-compose.yml --env-file .env up -d --build
   ```

## Windows Local Firewall (Optional LAN Testing)
Run PowerShell **as Administrator**:
```powershell
npm run open:gps-ports
```
