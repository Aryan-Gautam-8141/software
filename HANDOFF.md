# VandeTrack — Cross-Device & Cross-Account Handoff Guide

Welcome back! Read **[AGENTS.md](./AGENTS.md)** and **[HONEST-GAPS.md](./HONEST-GAPS.md)** at the start of any new session on any computer or account.

---

## 1. Current Verified State (`2026-12-30`)

1. **All 5 Components of `docs/03-PRODUCTION-IMPLEMENTATION-PLAN.md` Are Implemented (AIS-140 + GT06 Only — Zero Teltonika/TK103):**
   - **Backend (`apps/api`):** Express + Socket.IO (tenant-isolated rooms) + Framed TCP GPS Listeners (`AIS140 :5170`, `GT06 :5023`) + Unified `ingestTelemetry()` pipeline + Mathematical KPI engine + Watchdog scheduler (strict IST) + Pluggable MSG91/WhatsApp/Telegram/Email/FCM notification adapters + JWT Auth, scrypt hashing, hashed Safety PIN & RBAC guards + Strict Indian Zod validations (10-digit phone, RTO DL, plate, SIM, calendar date, SSRF-hardened webhooks) + Atomic JSON store (`apps/api/data/vandetrack-store.json` when `DATABASE_URL` is unset) + PostgreSQL/TimescaleDB/PostGIS repository adapter (`pgRepository.ts`).
   - **Frontend (`apps/web`):** Next.js 15 + React 19 + Tailwind CSS + Leaflet (in-place markers, real clustering, click-to-draw geofences, road-snapped Ramer-Douglas-Peucker corridors, public `?share=<token>` live map) + Recharts + Socket.IO (infinite reconnect + 4s HTTP polling fallback) + **7-tab TrackoBit-style Add Vehicle Wizard** + Redesigned `VehiclesView`, `DriversAndDocsView` (`+ Add Driver` modal), `AlertsView` (full rule edit + `flushStateSave`), `DealerHubView`, `AccountAndDiagView`, `GeofencesView`, `ReportsView`, branded `error.tsx` / `global-error.tsx`, and Capacitor 7 Android wrapper (`@capacitor/app`, `@capacitor/filesystem`, `@capacitor/share`).
   - **Infra (`infra/`):** Hardened Docker Compose (`TimescaleDB + PostGIS`, `Redis`, `Traccar v6` with `its.port=5170` & `forward.type=json`, `API`, `Web`, `Caddy 2` auto HTTPS/WSS, optional `geo` profile for self-hosted OSRM/Nominatim), `infra/db/001_schema.sql` (recursive RLS policies), `scripts/vps-setup.sh`, and `scripts/deploy-vps.sh`.
   - **Simulator Default:** `ENABLE_SIMULATOR=false` (real GPS hardware only unless explicitly enabled for local preview).
   - **Production Clean Boot:** Set `PRODUCTION_CLEAN_BOOT=true` on a fresh VPS so the store starts with only the root HQ tenant, the configured Super Admin, and the 6 system roles — zero demo vehicles/coins/invoices (verified 22/22 tests + live smoke, 2026-12-30).
2. **Honest Remaining Gaps Tracked Live:**
   - See **[HONEST-GAPS.md](./HONEST-GAPS.md)** — tracks every open production gap (VPS deployment, real vendor API keys, FCM `google-services.json`, release-signed HTTPS APK, GitHub SHA-256 sync, and deferred enterprise add-ons).

---

## 2. Documents Inside This Repo

| File | Purpose |
|---|---|
| [AGENTS.md](./AGENTS.md) | Permanent rules, brand tokens, architecture & working standard (strictly English) |
| [HONEST-GAPS.md](./HONEST-GAPS.md) | Living tracker of open & resolved production gaps |
| [docs/01-MASTER-SOFTWARE-PLAN.md](./docs/01-MASTER-SOFTWARE-PLAN.md) | Competitor scan (Millitrack, Uffizio/Trakzee, TrackoBit, Fleettrack) & feature blueprint |
| [docs/02-HONEST-ENGINEERING-ASSESSMENT.md](./docs/02-HONEST-ENGINEERING-ASSESSMENT.md) | Historical pre-fix audit proving the 10 P0 bugs (now resolved) |
| [docs/03-PRODUCTION-IMPLEMENTATION-PLAN.md](./docs/03-PRODUCTION-IMPLEMENTATION-PLAN.md) | Production hardening blueprint (implemented) |
| [docs/04-REAL-WORLD-IMPLEMENTATION.md](./docs/04-REAL-WORLD-IMPLEMENTATION.md) | Cloudonfire Ubuntu VPS (`87.232.72.155`) rollout guide |

---

## 3. Setup on Your Next Device (Windows / macOS / Linux)

```bash
git clone <YOUR_GITHUB_REPO_URL> vandetrack
cd vandetrack
npm install

# Terminal 1 — Backend API + Socket.IO + GPS TCP Listeners (port 4000, :5170, :5023)
npm run dev:api

# Terminal 2 — Next.js Web App (port 3000)
npm run dev:web
```

### Build & Verify
```bash
npm run build --workspace=@vandetrack/api
node --test apps/api/dist/__tests__/regression.test.js
npm run build --workspace=@vandetrack/web
```

### Optional: Rebuild `VandeTrack.apk`
Requires **JDK 17+** and **Android SDK (API 35)**:
- **Windows (PowerShell):** `npm run build:apk`
- **macOS / Linux:** `bash scripts/build-apk.sh`

---

## 4. Copy-Paste Prompt for Any New AI Session

```text
Read AGENTS.md, HANDOFF.md, and HONEST-GAPS.md to restore full context of VandeTrack. Communicate strictly in English and follow the Real-World Production Standard and Honest Gaps Auto-Tracking rules.

Briefly confirm current status and open gaps, then wait for my next instruction.
```
