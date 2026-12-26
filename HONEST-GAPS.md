# VandeTrack — Honest Production Gaps Tracker

> **Living Document (Permanent Rule):** Whenever any agent, developer, or audit discovers an honest remaining gap, security limitation, unverified step, mock/dry-run integration, test-data artifact, or production blocker in VandeTrack, **automatically append it here** under **Open Gaps** with date, severity, exact area/files, and what is required to close it. Never silently delete entries — move fixed items to **Resolved Gaps** with verification proof.

Last updated: `2026-12-26`

---

## Open Gaps Requiring External Secrets, VPS, Hardware, or Later Phases

### 1. Live Production VPS Deployment & Real Vendor API Keys
- **Date Logged:** `2026-12-26`
- **Severity:** `CRITICAL (Deployment)`
- **Area:** `infra/`, `.env`, Cloudonfire Ubuntu VPS (`87.232.72.155`)
- **Current State:** Local preview runs on `LOCAL_DISK_STORE`, HTTP LAN (`http://192.168.1.2:3005` / `:4000`), and `ENABLE_SIMULATOR=true`. External integrations (`Razorpay`, `Resend Email`, `FCM Push`, `MSG91`, `WhatsApp Cloud`, `Telegram`, `Exotel`, `VAHAN/SARATHI`) are coded and honestly return `DRY_RUN` without live credentials.
- **Required Fix:** Deploy `infra/docker-compose.yml` to the Ubuntu VPS with real secrets in `.env`, set `ENABLE_SIMULATOR=false`, enable `--profile geo` (if VPS has >=4 GB RAM) for self-hosted `OSRM`/`Nominatim`, and point physical `AIS-140` (`:5170`) & `GT06` (`:5023`) devices to the static public IPv4.
- **Status:** `OPEN`

### 2. Firebase FCM Config & Release-Signed HTTPS Android APK
- **Date Logged:** `2026-12-26`
- **Severity:** `HIGH (Mobile Release)`
- **Area:** `apps/web/android/`, `VandeTrack.apk`
- **Current State:** Backend FCM HTTP v1 dispatcher (`dispatchFcmPush`), `POST /api/devices/push-token`, and Capacitor `registerNativePushNotifications()` bridge are implemented. **However**, `@capacitor/push-notifications` is not installed yet, `android/app/google-services.json` is missing (requires your Firebase project), and `VandeTrack.apk` is still debug-signed over HTTP and outdated.
- **Required Fix:** Create Firebase project → add `google-services.json` → install `@capacitor/push-notifications` → generate release keystore → rebuild `VandeTrack.apk` pointing to `https://api.<domain>`.
- **Status:** `OPEN`

### 3. Normalized Multi-Replica Postgres CRUD & Redis BullMQ Workers
- **Date Logged:** `2026-12-26`
- **Severity:** `MEDIUM (Horizontal Scale)`
- **Area:** `apps/api/src/store/pgRepository.ts`, `apps/api/src/services/scheduler.ts`
- **Current State:** PostgreSQL now persists **100% of application CRUD state** across restarts via `vt_app_state` JSONB snapshot (plus `positions`/`alerts` hypertable writes via RLS `withTenantClient`). This makes **single-instance VPS deployments durable**. However, running **multiple load-balanced API replicas** simultaneously will still require refactoring each entity table to normalized SQL CRUD + Redis/BullMQ job queues + SMTP/PDF binary generation (currently CSV email attachment via `RESEND_API_KEY` REST API).
- **Required Fix:** Migrate core CRUD routes to per-table SQL + add `ioredis`/`bullmq` workers when scaling beyond a single VPS API instance.
- **Status:** `OPEN`

### 4. GitHub Push Sync (`Aryan-Gautam-8141/software`)
- **Date Logged:** `2026-12-26`
- **Severity:** `MEDIUM (Release Hygiene)`
- **Area:** GitHub remote (`SHA-256` repo format vs local `SHA-1` `.git`)
- **Current State:** All recent verified improvements (live movement/reconnect/first-fix, 7-tab Add Vehicle Wizard, `VehiclesView` redesign, `AlertsView` full edit/sync, `DriversAndDocsView` redesign + modal, strict cross-app Indian validation, deep re-audit, Razorpay live fetch, Postgres snapshot persistence, geocoder cache, Email/FCM adapters, subscription expiry lifecycle, bulk-update, cert KYC/photos, `i18n` expansion, `HANDOFF.md`/`AGENTS.md` sync, and clean `next build`) are **local only** and not pushed yet.
- **Required Fix:** Confirm when you want these changes pushed using the SHA-256 clone workflow under `ddrchromebook-tech`.
- **Status:** `OPEN`

### 5. Deferred `npm audit` High Advisories (Breaking Major Upgrades)
- **Date Logged:** `2026-12-26`
- **Severity:** `MEDIUM (Dependencies)`
- **Area:** `package.json` / `package-lock.json`
- **Current State:** Earlier `npm audit --omit=dev --audit-level=high` reported 3 advisories whose fixes require breaking major bumps (`next@16.x`, `zod@4.x`). Intentionally did **not** run `npm audit fix --force`.
- **Required Fix:** Schedule a controlled upgrade & regression-test branch for Next.js / Zod major versions.
- **Status:** `OPEN`

### 6. Phase-3 Hardware-Specific & Govt Enterprise Add-Ons
- **Date Logged:** `2026-12-26`
- **Severity:** `LOW–MEDIUM (Roadmap Scope)`
- **Area:** `apps/api/src/services/`, `ReportsView.tsx`, `DealerHubView.tsx`
- **Current State:** Core 26 reports, AIS-140 cert photos/KYC, bulk-update, subscription expiry, and `EN/HI/TA` common dictionary are implemented. Remaining roadmap items requiring vendor partnerships or specialized hardware include:
  - 4G Dashcam live video streaming & ADAS/DMS clips
  - Tire/TPMS, Elock, AdBlue, Eye Sensor, DVIR, deep OBD-CAN fault reports & Heat Map chart
  - Live FASTag bank API sync, E-Way Bill API, SIM-based tracking fallback
  - Full 150+ granular UI-hide RBAC flag editor, payment set-off tracking, Cloud Download Center, and separate Technician/Flutter native apps
  - Full-page translation of every long prose paragraph/report label beyond the core `EN/HI/TA` dictionary
- **Required Fix:** Implement incrementally after live customer launch based on paying hardware/fleet demand.
- **Status:** `OPEN`

### 7. Live Event-to-Counter Automation for `poi.visitsToday` & Driver Incident Counts
- **Date Logged:** `2026-12-26`
- **Severity:** `LOW–MEDIUM (Telemetry Automation)`
- **Area:** `apps/api/src/services/telemetryPipeline.ts`, `apps/api/src/services/reports.ts`
- **Current State:** `driver_rag` and `driver_activity` reports now dynamically compute R.A.G. score (`100 - harsh*3 - rapid*2 - overspeed*2`, clamped `0–100`) and grade (`G >= 80`, `A >= 60`, `R < 60`) from stored driver counters. **However**, `telemetryPipeline.ts` does not yet automatically increment `driver.harshBraking` / `driver.overspeedCount` / `poi.visitsToday` on every live hardware alert or POI entry transition.
- **Required Fix:** Wire POI enter transition → `poi.visitsToday += 1` (with IST daily reset) and hardware harsh/overspeed alerts → assigned driver's counters in `telemetryPipeline.ts`.
- **Status:** `OPEN`

---

## Resolved Gaps Log

| Date Resolved | Gap | Fix & Verification |
| --- | --- | --- |
| `2026-12-26` | Duplicate React key crash (`pkt-test-...`) in Raw TCP Packets | Deduplicated `livePackets` & `packets` by `id` in `VandeTrackApp.tsx` & `AccountAndDiagView.tsx`; switched packet IDs to `crypto.randomUUID()` in `tcpListener.ts`. Verified 5/5 concurrent bursts unique. |
| `2026-12-26` | Unbounded `Date.now()` ID collisions & VPS UTC timezone drift | Replaced entity `Date.now()` IDs with UUIDs across API services; enforced IST (`Asia/Kolkata`) in `scheduler.ts` & client quiet hours. Verified 9/9 regression tests. |
| `2026-12-26` | Weak phone/DL/SIM/plate & unscoped `scheduled-reports` validation | Added shared strict Indian validation helpers (API + Web), `ScheduledReportSchema`, tenant scoping, duplicate driver-phone/SIM `409`, and `flushStateSave`. Verified 25/25 live checks. |
| `2026-12-26` | Razorpay `verify` missing authority, replay protection & live amount fetch | Added `requireAuthority('COIN_BANKING_AUTHORITY')`, `paymentId` replay `409`, `flushStateSave`, AND server-to-server `fetchRazorpayPayment()` confirming `status === 'captured'`, `order_id`, and crediting Razorpay's amount (refuses unverified `DRY_RUN` credits). Verified live. |
| `2026-12-26` | Postgres write-only (`scheduleSaveState` skipped when `DATABASE_URL` set) | Added `vt_app_state` JSONB table (`001_schema.sql`), `loadAppStateFromPg`/`saveAppStateToPg` (`pgRepository.ts`), and wired `repository.ts` + `index.ts` boot/shutdown so single-instance VPS deployments retain 100% of CRUD state in Postgres alongside TimescaleDB hypertable writes. |
| `2026-12-26` | Missing geocoder grid cache, Email/CSV scheduled delivery, FCM server adapter & `geo` Compose profile | Added bounded 111m grid-cell `geocoderCache.ts` (`GET /api/geo/reverse`, `/api/geo/cache-stats`), `dispatchEmail()` with CSV attachment, `dispatchFcmPush()` + `POST /api/devices/push-token`, `registerNativePushNotifications()` bridge, and optional `profiles: ["geo"]` (`osrm` + `nominatim`) in `infra/docker-compose.yml`. Verified live. |
| `2026-12-26` | Missing subscription expiry lifecycle, bulk vehicle update & AIS-140 cert photos/KYC | Added IST subscription expiry pass in `scheduler.ts`, `PATCH /api/vehicles/bulk-update` (registered before `/vehicles/:id`), PAN + Aadhaar last-4 + max-4 fitment photo upload/preview (`FitmentCertSchema` + `DealerHubView.tsx`), and expanded `EN/HI/TA` `i18n.ts`. Verified live (`12/12 PASS`). |
| `2026-12-26` | Production `next build` unverified | Stopped dev server cleanly and ran `npm run build --workspace=@vandetrack/web` → exit `0`, `5/5` static pages built cleanly. |
| `2026-12-26` | Pre-existing invalid test records (`drv-9c573f5c`, `cal-fda3d93e`) | Removed cleanly from `apps/api/data/vandetrack-store.json` while API stopped and verified absent via `/api/bootstrap`. |
| `2026-12-26` | Outdated `HANDOFF.md` & `AGENTS.md` | Rewrote `HANDOFF.md` (removed Teltonika/TK103, updated state & build commands) and updated `AGENTS.md` with honest Postgres note and permanent `HONEST-GAPS.md` auto-tracking rule. |
| `2026-12-26` | Reports math drift (`₹5.43/km` vs live km), missing 13th chart bar, EV fuel inclusion & fuel first-fix/slosh drift | Replaced stale `phase3` fetch with live `useMemo` calculation in `ReportsView.tsx` synced with `scopedVehicles`/`expenses`/`tolls`; removed `.slice(0, 12)` and added dual Y-axes + live `<tfoot>` totals row; excluded EVs from fuel totals in `integrations.ts`; guarded `kpiMath.ts` against `0L→150L` boot fills, `<0.15L` slosh noise, and `<0.5L` absurd mileage ratios. Verified `9/9` regression tests + live exact reconciliation (`2496.2 km`, `₹12680`, `₹5.08/km`). |
