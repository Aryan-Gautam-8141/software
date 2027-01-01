# AI Agent Context & Working Rules — VandeTrack

Read this file and `HANDOFF.md` at the start of any new session on any device or account.

## Communication & Conduct Rules
1. **Language:** Strictly **English only** (do NOT switch to Hindi or Hinglish).
2. **Honesty & Verification:** Be completely candid about bugs, stubs, and production gaps. Always verify builds and behavior with automated tests / live checks before claiming completion.
3. **Real-World Production Standard (Permanent Rule):** Everything in this project is intended for **real-world deployment and live customer/hardware usage**. Design, implement, and review every past and future change accordingly:
   - Never rely on demo-only shortcuts, fake/fabricated telemetry, hardcoded mock success responses, or silently swallowed errors.
   - Always enforce authentication, authorization/tenant isolation, input validation, audit safety, raw certified GPS integrity, rate limiting, and explicit error handling.
   - Keep external integrations honest (`SENT` / `LIVE` vs `DRY_RUN` / `NOT_CONFIGURED`) and configurable via `.env` (never hardcode vendor demo servers or secrets for production).
   - Keep `ENABLE_SIMULATOR=false` as the default so production runs on real `AIS-140` / `GT06` hardware only.
   - Proactively flag any public/rate-limited dependency, HTTP/debug-signing limitation, RAM/local-file limitation, or missing hardware/VPS requirement before rollout.
   - **Honest Gaps Auto-Tracking (Permanent Rule):** Maintain `HONEST-GAPS.md` at the repo root (`e:\SOFTWARE\HONEST-GAPS.md`). Whenever any new honest remaining gap, security limitation, unverified step, mock/dry-run integration, test-data artifact, or deployment blocker is discovered in any future task or audit, **automatically append it to `HONEST-GAPS.md`** under **Open Gaps** (with date, severity, area/files, and required fix). When a gap is fixed and verified, move it to **Resolved Gaps** with verification proof.
4. **Brand Identity:** **VandeTrack** (`vandetrack.com`, DDR Technologies Solutions):
   - Primary Emerald Green: `#0e7a3d` (`--vt-green`), dark `#0a5c2e`, soft `#e8f5ee`
   - Saffron Orange Accent: `#f2790d` (`--vt-orange`), dark `#d9660a`, soft `#fff1e3`
   - Light Canvas: `#f6faf7` | Dark Mode Canvas: `#0c1310` | KPI Blue: `#1976d2`
   - Fonts: `Manrope` (body), `Space Grotesk` (display/headings/numbers), `Noto Sans Devanagari`
   - Logo: `apps/web/public/images/vandetrack-logo.png`

## Architecture Overview (AIS-140 + GT06 Primary; Teltonika/TK103 Optional Compat)
- `apps/web` — Next.js 15 + React 19 + Tailwind CSS + Leaflet (in-place markers, real grid clustering, click-to-draw geofences, public `?share=<token>` live map) + Recharts + Socket.IO + **Capacitor 7 Android APK** (`@capacitor/app`, `@capacitor/filesystem`, `@capacitor/share`, JDK 17 toolchain overrides).
- `apps/api` — Node.js + TypeScript + Express + Socket.IO (tenant-isolated rooms) + Framed TCP GPS Listeners (`AIS140 :5170`, `GT06 :5023`, optional compat `TELTONIKA :8501` + `TK103 :8787` — env-gated `ENABLE_TELTONIKA_LISTENER`/`ENABLE_TK103_LISTENER`, off by default) + Unified `ingestTelemetry()` pipeline + State-transition alert engine + Offline/Document/Safe-Parking/Subscription watchdog scheduler (strict IST) + Pluggable MSG91/WhatsApp/Telegram/Email/FCM notification adapters + JWT Auth & hashed Safety PIN + Strict Indian Zod schemas + Atomic JSON disk persistence (`apps/api/data/vandetrack-store.json`) with PostgreSQL/TimescaleDB/PostGIS position, alert & snapshot persistence (`pgRepository.ts`) when `DATABASE_URL` is set.
- `infra/` — Hardened Cloud VPS Docker Compose (`TimescaleDB + PostGIS`, `Redis`, `Traccar v6` with `its.port=5170` & `forward.type=json`, `API`, `Web` with build-args, `Caddy 2` auto HTTPS/WSS, optional `geo` profile for self-hosted OSRM/Nominatim), `infra/db/001_schema.sql`, `infra/db/002_seed.sql`, `infra/Caddyfile`, and `scripts/vps-setup.sh`.
- **Simulator default:** `ENABLE_SIMULATOR=false` (real GPS hardware only unless explicitly enabled).
- **Portal integration (2026-12-30):** The live monolith prototype `devrana778410-arch/vandetrack-portal` is being merged into this repo phase-wise (owner-delegated best-and-reliable method). Phase 1 assets/docs/scripts transferred — see `docs/07-PORTAL-TO-SOFTWARE-INTEGRATION.md` for the full porting blueprint (Teltonika/TK-103 parsers, UTP forwarder, ops portal, mobile UI fixes). Do not blind-copy portal code (SQLite/SSE/Vite) over this Next/Postgres stack. **Phase 2 landed 2026-12-30:** Teltonika Codec 8/8E + Coban/TK103 parsers/listeners/wizard/schemas/tests ported (23/23 API tests incl. live loopback), portal mobile fixes (drawer peek, bottom-sheet modals, phone nav) ported as behaviour/CSS into our Next UI, vehicle sprites wired as drawer illustrations. The old "Zero Teltonika/TK103" rule is hereby amended: AIS-140/GT06 remain primary; Teltonika/TK103 are data-only compat listeners (Teltonika downlink is SMS-only and honestly reported as not-sent).

## Current Status
- **Completed & Verified:**
  - All 5 components of `docs/03-PRODUCTION-IMPLEMENTATION-PLAN.md` (10 P0 bugs fixed, Teltonika/TK103 removed from the primary stack (later re-added 2026-12-30 as optional Phase-2 compat listeners — see below)).
  - **Phase 2 Production Operations:** Full CRUD for Drivers, Documents (auto-status), Tolls, Vehicle Expenses (+ `expense_summary` report), Vehicle Edit/Delete modal, Bulk CSV Vehicle Import (`POST /api/vehicles/bulk-import`), Watchdog scheduler (`offline` / `document expiry` / `safe parking schedule`), multi-channel dispatcher (honest `DRY_RUN` without keys), and Dockerfile build-arg fixes.
  - **Phase 3 Enterprise, Postgres Adapter & India APIs:** Parameterized TimescaleDB/PostGIS repository (`apps/api/src/store/pgRepository.ts` with RLS scoping), Razorpay order/HMAC signature verification & webhook, VAHAN RC / SARATHI DL / Exotel Click-to-Call pluggable adapters, HMAC-signed outbound ERP webhooks, EV/BMS + Cold-Chain + Fuel + Cost/km analytics (`GET /api/analytics/phase3`), secret-safe launch preflight (`GET /api/ops/preflight`), `scripts/deploy-vps.sh` safety guard, **9/9 automated tests passing** (including live TCP loopback), and rebuilt `apksigner`-verified `VandeTrack.apk`.
- **Next Recommended Step (Live VPS Go-Live):**
  - Provision an Ubuntu Cloud VPS with a Static Public IPv4, fill real secrets in `.env` and `infra/traccar/traccar.xml`, run `bash scripts/vps-setup.sh` then `bash scripts/deploy-vps.sh`, and point physical `AIS-140` (`:5170`) and `GT06` (`:5023`) hardware.
  - Note: Docker Desktop on the local Windows dev PC requires enabling virtualization / Virtual Machine Platform + WSL2 and running `winget install -e --id Docker.DockerDesktop` in an Administrator PowerShell.
