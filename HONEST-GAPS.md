# VandeTrack — Honest Production Gaps Tracker

> **Living Document (Permanent Rule):** Whenever any agent, developer, or audit discovers an honest remaining gap, security limitation, unverified step, mock/dry-run integration, test-data artifact, or production blocker in VandeTrack, **automatically append it here** under **Open Gaps** with date, severity, exact area/files, and what is required to close it. Never silently delete entries — move fixed items to **Resolved Gaps** with verification proof.

Last updated: `2026-12-28`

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
- **Current State:** Recent local fixes (Vehicles donut & KPI redesign, solid TopNav + Tailwind RGB-opacity fix, Reports dark-mode chart upgrade, Corridor Overspeed anti-spam/hysteresis, White-Label RGB theme sync, full Dealer Hub 8-tab overhaul, GeoFences & POI Studio overhaul + live POI visit / Driver R.A.G. automation, Map View / LiveDrawer overhaul, all 9 Vehicle Quick Actions + Immobilizer fresh-fix interlock, streamlined 3-tab Vehicle Add + Device Stock API + `Save & Next` auto-fill, Secondary SIM support, and full-stack `Add Transporter` + `Add Device` + `Add Vehicle` security/validation/UI overhauls) are **local only** and not pushed to `Aryan-Gautam-8141/software` yet (last pushed commit: `168f0d8`).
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
  - Remaining 21 UI-scope authorities in the RBAC matrix (5 core authorities are now actively backend-enforced with live JWT sync & full Role CRUD) plus full 150+ granular UI-hide RBAC toggles, payment set-off tracking, Cloud Download Center, and separate Technician/Flutter native apps
  - Full-page translation of every long prose paragraph/report label beyond the core `EN/HI/TA` dictionary
- **Required Fix:** Implement incrementally after live customer launch based on paying hardware/fleet demand.
- **Status:** `OPEN`

### 7. TimescaleDB `positions`/`alerts` UUID Mismatch & 20-Minute History Cap
- **Date Logged:** `2026-12-26`
- **Severity:** `CRITICAL (Data Retention / Live History)`
- **Area:** `apps/api/src/store/pgRepository.ts`, `infra/db/001_schema.sql`, `apps/api/src/services/telemetryPipeline.ts`, `apps/api/src/routes/api.ts`
- **Current State:** `001_schema.sql` defines `positions.vehicle_id`, `alerts.tenant_id`, and `alerts.vehicle_id` as `UUID` foreign keys, and `pgRepository.ts` casts `$1::uuid` / `$2::uuid`. However, the app generates prefixed string IDs (`veh-...`, `t-root`, `t-cli-1`) stored in `vt_app_state` JSONB (not in normalized `vehicles`/`tenants` rows). With `DATABASE_URL` set, `persistPositionPg()` and `persistAlertPg()` fail silently with Postgres `invalid input syntax for type uuid`, leaving TimescaleDB empty. Meanwhile, in-memory `playbackHistory` is capped at `MAX_PLAYBACK_POINTS = 120` (~20 minutes of driving at 10s AIS-140 intervals), so multi-day playback and historical reports lose older routes.
- **Required Fix:** Create clean TEXT-keyed TimescaleDB `vt_positions` / `vt_alerts` hypertables (or migrate entity IDs to real UUIDs with synced rows) AND query `/api/vehicles/:id/playback` & `/api/vehicles/:id/stats` directly from TimescaleDB for historical dates with automated compression/retention policies.
- **Status:** `OPEN`

### 8. Single-Row JSONB Write Amplification, Base64 Photo Bloat & Missing Automated Backups
- **Date Logged:** `2026-12-26`
- **Severity:** `HIGH (VPS Performance & Disaster Recovery)`
- **Area:** `apps/api/src/store/repository.ts`, `apps/api/src/store/pgRepository.ts`, `infra/`
- **Current State:** `ingestTelemetry()` triggers `scheduleSaveState()` every 800ms, serializing the entire `AppState` (including up to 4 × 450 KB base64 AIS-140 fitment photos per certificate) into a single `vt_app_state` JSONB row. Under active fleet traffic on a 2 GB RAM / 30 GB NVMe VPS, this causes heavy CPU spikes, Postgres WAL/TOAST bloat, and rapid disk growth. Additionally, there is no automated off-VPS `pg_dump` backup job for GST invoices, coin balances, and certificates.
- **Required Fix:** Move fitment photos to object storage / disk volume (outside `AppState` JSONB), separate hot telemetry writes from infrequent CRUD snapshot saves (or migrate to normalized SQL CRUD), and schedule encrypted daily `pg_dump` off-VPS backups (S3 / Cloudflare R2 / Backblaze B2).
- **Status:** `OPEN`

### 9. Clean Production Boot Seed Mode Missing (Demo Records Loaded on Fresh VPS)
- **Date Logged:** `2026-12-26`
- **Severity:** `HIGH (Launch Readiness)`
- **Area:** `apps/api/src/store/seed.ts`, `apps/api/src/index.ts`
- **Current State:** On a fresh VPS with an empty database, `createSeedState()` automatically seeds 12 demo vehicles, fake dealers/resellers, demo GST invoices, and 12,475 fake coins.
- **Required Fix:** Add a `PRODUCTION_CLEAN_BOOT=true` mode that initializes only the root `VandeTrack HQ` tenant, the configured `ADMIN_EMAIL`/`ADMIN_PASSWORD` Super Admin user, and the 6 system RBAC roles — zero demo vehicles, alerts, or invoices.
- **Status:** `OPEN`

### 10. Commercial Map Tiles, OSRM & Nominatim Rate Limits
- **Date Logged:** `2026-12-26` (Immobilizer fresh-fix interlock resolved `2026-12-28`)
- **Severity:** `MEDIUM–HIGH (Reliability / Scale)`
- **Area:** `apps/web/src/components/LiveMap.tsx`, `apps/api/src/services/roadRouting.ts`
- **Current State:** `tile.openstreetmap.org`, `router.project-osrm.org`, and `nominatim.openstreetmap.org` are public community servers that throttle or block commercial fleet apps under heavy live traffic.
- **Required Fix:** Switch map tiles to a commercial provider (MapTiler / Mappls / Google Maps / self-hosted vector tiles) and self-host OSRM/Nominatim when upgrading to 4–8 GB RAM.
- **Status:** `OPEN`

### 11. Live VPS Collision (`TB Track lite` on `:3000`/`:5023`), Missing `api.vandetrack.com` DNS & No Local SSH Key
- **Date Logged:** `2026-12-28`
- **Severity:** `CRITICAL (Rollout Blocker)`
- **Area:** Cloudonfire VPS (`87.232.72.155`), Cloudflare DNS (`vandetrack.com`), local SSH config
- **Current State:** Live network probes show `app.vandetrack.com` already resolves to `87.232.72.155`, **`api.vandetrack.com` and `gps.vandetrack.com` do not exist yet**, ports **`80`/`443`/`4000`/`5170`/`5055` are closed**, and ports **`3000` (`VandeTrack | TB Track lite`, HTTP 200) and `5023` are already occupied** on the VPS. Local SSH (`~/.ssh`) has no key authorized for `root@87.232.72.155` (`Permission denied (publickey,password)`), so deployment cannot be executed automatically from this PC.
- **Required Fix:** (1) Inspect and back up the existing `:3000` / `:5023` service and its database over SSH before changing anything; (2) add Cloudflare `A` record `api` → `87.232.72.155` (DNS only / grey cloud) and optionally `gps` → `87.232.72.155` (DNS only); (3) either front the existing `:3000` app with Caddy first (zero downtime / zero collision) or run `bash scripts/vps-setup.sh` + `bash scripts/deploy-vps.sh` after backing up and stopping the old `:3000`/`:5023` processes.
- **Status:** `OPEN`

---

## Resolved Gaps Log

| Date Resolved | Gap | Fix & Verification |
| --- | --- | --- |
| `2026-12-28` | `getApiUrl()` ignored `NEXT_PUBLIC_API_URL` on production domains (would call `https://app.vandetrack.com:4000` behind Caddy) & API landing page linked back to `api.*` | Updated [api.ts](file:///e:/SOFTWARE/apps/web/src/lib/api.ts) so `getApiUrl()` / `getWsUrl()` honor explicit non-localhost `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL` (and never append `:4000` on HTTPS origins) while keeping LAN `:4000` fallback on local HTTP IPs; updated [index.ts](file:///e:/SOFTWARE/apps/api/src/index.ts) HTML landing link to point to `CORS_ORIGIN` (`https://app.vandetrack.com`). Also saved SHA-256 verified local backup `apps/api/data/backups/vandetrack-store-20261228-160306.json`. Verified API `tsc` build & Web `tsc --noEmit` exit `0`. |
| `2026-12-28` | `Add Vehicle` all-zero IMEI / partial & Null-Island coords, missing suspended/`404` tenant guards, ignored per-vehicle `overspeedLimitKmph`, unvalidated attributes (`rtoCode`/chassis/engine/ICCID/VTS/APN), EV `fuelCapacity`, GT06/AIS-140 contradiction, missing `Plan Term`→`Plan Expiry` auto-sync, stale Dealer Hub tenant vehicle counts & vertical clipping | Hardened `CreateVehicleSchema` (`schemas.ts`) and `POST /api/vehicles` + `POST /api/vehicles/bulk-import` (`api.ts`): rejected all-zero IMEIs, partial/Null-Island coords, invalid APN/VTS/ICCID/RTO/overspeed/chassis/engine, GT06+AIS140/NavIC contradictions (`400`), suspended tenants (`409`), missing tenants (`404`), duplicate VTS/ICCID (`409`), forced `fuelCapacity=0` on `EV`, respected explicit `hasNavic=false`, and inherited paired stock metadata; wired per-vehicle `attributes.overspeedLimitKmph` into `telemetryPipeline.ts` KPI `overspeedKm` math; rebuilt Tab 3 (`VehicleAddWizard.tsx`) into 3 clean non-clipped cards with full inline Dual-SIM + APN + Luhn + duplicate checks, suspended/transfer warnings, RTO auto-suggestion, `Plan Term`→`Plan Expiry` sync, past-expiry warning, and full client-side range validation; added live `recomputeTenantVehicleCounts()` in `VandeTrackApp.tsx`. Verified `20/20` API regression tests + Web `tsc --noEmit` exit `0` + live HTTP checks. |
| `2026-12-28` | `Add Device` cross-tenant stock IMEI hijack, stock-SIM collision, GT06/AIS-140 contradiction, hardcoded Airtel APN for Jio/Vi/BSNL, weak ICCID/VTS/APN validation, falsy-`0` SOS bug, silent stock load error, unmanageable stock tray & bottom clipping | Hardened `CreateDeviceStockSchema`/`UpdateDeviceStockSchema` (`apps/api/src/routes/schemas.ts`) and `/api/devices` + `/api/vehicles` (`apps/api/src/routes/api.ts`): blocked cross-tenant stock hijack (`403`), enforced cross-vehicle/stock uniqueness on IMEI, SIM, ICCID & VTS (`409`), blocked suspended-tenant stock assignment (`409`), enforced protocol coherence (GT06 cannot enable AIS-140/NavIC; AIS-140 requires `sosCount >= 1`), added provider-aware APN defaults, `PATCH /api/devices/:id`, and vehicle-edit stock sync; rebuilt `Add Device` in `VehicleAddWizard.tsx`, `Modals.tsx` & `VandeTrackApp.tsx` into 3 compact non-clipped cards with live IMEI digit/Luhn & SIM duplicate feedback, expandable Unassigned Stock tray (one-click Pair & Delete), Detected Live Hardware quick-fill, suspended-account warning, and retryable stock loading. Verified `19/19` API regression tests + Web `tsc --noEmit` exit `0` + live HTTP CRUD/guard checks. |
| `2026-12-28` | `Add Transporter` RBAC authority mismatch, duplicate/empty `customDomain` collision, invalid `extendDate < dueDate` & punctuation-only usernames, browser admin-autofill leak, and top scroll-clipping | Hardened `POST /api/tenants` (`apps/api/src/routes/schemas.ts`, `apps/api/src/routes/api.ts`) to reject punctuation-only usernames (`400`) and `subscriptionExtendDate < subscriptionDueDate` (`400`), derive role-matched default authorities intersected with caller permissions (never granting `ALL_AUTHORITIES`), and guarantee unique non-empty `customDomain` slugs (`409` on explicit duplicate); redesigned `Add Transporter` in `VehicleAddWizard.tsx`, `Modals.tsx`, and `VandeTrackApp.tsx` into 3 clean card sections with `autoComplete="off"`/`new-password`, live Login ID preview & password-match feedback, GSTIN & Parent Org inputs, `<form>` Enter submit, `Escape` close, tab-switch scroll-to-top, `canCreateTenant` RBAC guard, date `min` auto-sync, numeric range checks, and immediate `tenants`+`users`+`roles` state sync. Verified `18/18` API regression tests + Web `tsc --noEmit` exit `0` + live HTTP guard checks. |
| `2026-12-28` | Broken Vehicle Quick Actions handoffs, Immobilizer stale/unfixed cut hazard, static Live Share `(0,0)` ocean map, blank Playback trap & incomplete Vehicle Edit | Overhauled all 9 Quick Actions for existing & newly added vehicles (`Modals.tsx`, `VandeTrackApp.tsx`, `DriversAndDocsView.tsx`, `ReportsView.tsx`, `LiveMap.tsx`, `api.ts`, `schemas.ts`): added `SafeParkingModal` (instant + IST schedule), enforced backend + UI Immobilizer fresh-fix interlock (`<= 120s` & valid non-zero GPS lock), upgraded Live Share HTML & `?share` with 10s live polling + pending-GPS notice + IST expiry + LAN-safe clipboard copy, wired exact vehicle-scoped handoffs for Expenses, Fuel/EV Battery Report, Document Reminders, and Create GeoFence, added 0-trail Playback guard + exit banner, and expanded `EditVehicleModal` + backend `PATCH`/`DELETE` cascade (`regNumber`, `fuelCapacity`, `odometerKm`, `planExpiry`, orphaned docs/shareLinks cleanup + `flushStateSave`). Verified `16/16` API regression tests + Web `tsc --noEmit` exit `0`. |
| `2026-12-26` | Map View tile seam, marker/plate pile-up, ghost cluster bubbles, 60fps idle rAF burn, IST playback date mismatch, cross-vehicle drawer stat leak & private geofence ping leak | Added `.leaflet-tile-container img.leaflet-tile` subpixel bleed fix in `globals.css`; overhauled `LiveMap.tsx` with screen-space collision-aware label layout, initial fleet `fitBounds`, ghost cluster teardown (`wasClusteredRef`), proper `<LayoutGrid>` cluster icon, honest `NO DATA`/`EXPIRED`/`LOCKED` badges, single tile layer + per-layer attribution, demand-driven glide rAF loop, interactive live-count status filter legend, search empty state, Escape key handling, and IST playback trail distance; fixed IST date pills, cross-vehicle `periodStats` leak, honest live badge, Google Maps link, and full-fleet refresh in `LiveDrawer.tsx` & `VandeTrackApp.tsx`; fixed IST `/playback` filter & tenant-isolated `/ping` in `api.ts`. Verified `15/15` API regression tests + Web `tsc --noEmit` exit `0`. |
| `2026-12-26` | Static `poi.visitsToday` & manual Driver R.A.G. counters + GeoFences/POI Studio gaps (no live occupancy, speed-limit removal bug, missing Null Island guards, unlabeled modals) | Wired real outside→inside POI entry transitions (`poi.visitsToday += 1` with IST daily rollover) and harsh-braking / rapid-accel / overspeed driver R.A.G. scoring in `telemetryPipeline.ts` with live Socket.IO `poi:updated`/`driver:updated` events; added live `insideVehicleCount`/`insideVehicleRegs`, Null Island `(0,0)` guards on POST/PATCH/KML, and `flushStateSave` on all geofence/POI routes in `api.ts`; overhauled `GeofencesView.tsx` with 4-card KPI strip, live vehicle occupancy chips, Circle/POI interactive map previews, explicit speed-limit toggle sending `null` to clear, one-click `Map` focus, labeled forms, and CSV export. Verified `14/14` API regression tests + Web `tsc --noEmit` exit `0`. |
| `2026-12-26` | Duplicate React key crash (`pkt-test-...`) in Raw TCP Packets | Deduplicated `livePackets` & `packets` by `id` in `VandeTrackApp.tsx` & `AccountAndDiagView.tsx`; switched packet IDs to `crypto.randomUUID()` in `tcpListener.ts`. Verified 5/5 concurrent bursts unique. |
| `2026-12-26` | Unbounded `Date.now()` ID collisions & VPS UTC timezone drift | Replaced entity `Date.now()` IDs with UUIDs across API services; enforced IST (`Asia/Kolkata`) in `scheduler.ts` & client quiet hours. Verified 9/9 regression tests. |
| `2026-12-26` | Weak phone/DL/SIM/plate & unscoped `scheduled-reports` validation | Added shared strict Indian validation helpers (API + Web), `ScheduledReportSchema`, tenant scoping, duplicate driver-phone/SIM `409`, and `flushStateSave`. Verified 25/25 live checks. |
| `2026-12-26` | Built-in `Corridor Overspeed` 30s spam loop, zero GPS jitter hysteresis & forced `['PUSH']` fallback | Updated `apps/api/src/services/alerts.ts` so `Corridor Overspeed` respects `alertPreferences.defaultCooldownSec` (default `180s`), adds `+3 km/h` GPS jitter hysteresis (re-arms below limit), and honestly records `['IN_APP']` when `pushEnabled` is `false`. Capped NH-48 simulator cruising speed (`78 km/h`) in `simulator.ts`. Verified API build `0` and `9/9` regression tests (including jitter, cooldown, and `IN_APP` assertions). |
| `2026-12-26` | Static RBAC Roles cards with fake user counts (`383`), nonexistent tenant `roleId`s, and stale JWT authorities | Added `rbacCatalog.ts`, live `userCount` computation from `state.users`, full `GET/POST/PATCH/DELETE /api/roles` + `GET /api/users` + `PATCH /api/users/:id/role`, immediate live authority lookup in `auth.ts`, fixed tenant `roleId` (`role-dealer`/`role-fleet`/`role-personal`), lockout guards, and interactive RBAC Role Matrix & User Role Assignment UI in `DealerHubView.tsx`. Verified `10/10` API regression tests + Web `tsc --noEmit` exit `0`. |
| `2026-12-26` | Static Resellers & Dealers cards with stale hardcoded `vehicleCount` (`35` vs `13` real) & missing CRUD | Added `enrichTenantsWithLiveStats()` (reconciled direct + full sub-tree vehicle & sub-org counts), `wouldCreateTenantCycle()` hierarchy guard, `GET/PATCH/DELETE /api/tenants`, and interactive Resellers & Dealers KPI strip, tier/status filters, Send Coins shortcut, Suspend/Activate toggle, and Create/Edit Organization modal in `DealerHubView.tsx`. Verified `11/11` API regression tests + Web `tsc --noEmit` exit `0`. |
| `2026-12-26` | Coins & GST Billing missing auth guards, paise rounding mismatch, status/mode contradictions, & unlabeled UI | Added billing authority guards on `POST/PATCH/DELETE /api/invoices`, suspended-recipient transfer block (`409`), exact 2-decimal paise GST math (`CGST+SGST`/`IGST`), status↔payment-mode sync, `PAID` invoice delete audit lock (`409`), `flushStateSave`, printable Indian GST Tax Invoice modal (SAC 998314), Wallet Ledger timestamps/filters/CSV export, Alert Wallet top-up tab, and financial KPI strip in `DealerHubView.tsx`. Verified `12/12` API regression tests + Web `tsc --noEmit` exit `0`. |
| `2026-12-26` | Dealer Hub Technician Jobs, AIS-140 Cert, CRM & India APIs unlabeled forms, missing SLA alerts, Hinglish notice, & missing cert delete | Normalized JobSheet & Enquiry phones, added collision-safe cert/ticket numbers + `DELETE /api/fitment-certs/:id` + `flushStateSave`, replaced Hinglish seed announcement with English, added fleet auto-fill pickers, interactive 3-copy AIS-140 switcher, SLA Overdue alerts, Redial buttons, labeled VAHAN/SARATHI/Webhook forms, and Launch Preflight progress bars & filters in `DealerHubView.tsx`. Verified `13/13` API regression tests + Web `tsc --noEmit` exit `0`. |
| `2026-12-26` | Razorpay `verify` missing authority, replay protection & live amount fetch | Added `requireAuthority('COIN_BANKING_AUTHORITY')`, `paymentId` replay `409`, `flushStateSave`, AND server-to-server `fetchRazorpayPayment()` confirming `status === 'captured'`, `order_id`, and crediting Razorpay's amount (refuses unverified `DRY_RUN` credits). Verified live. |
| `2026-12-26` | Postgres write-only (`scheduleSaveState` skipped when `DATABASE_URL` set) | Added `vt_app_state` JSONB table (`001_schema.sql`), `loadAppStateFromPg`/`saveAppStateToPg` (`pgRepository.ts`), and wired `repository.ts` + `index.ts` boot/shutdown so single-instance VPS deployments retain 100% of CRUD state in Postgres alongside TimescaleDB hypertable writes. |
| `2026-12-26` | Missing geocoder grid cache, Email/CSV scheduled delivery, FCM server adapter & `geo` Compose profile | Added bounded 111m grid-cell `geocoderCache.ts` (`GET /api/geo/reverse`, `/api/geo/cache-stats`), `dispatchEmail()` with CSV attachment, `dispatchFcmPush()` + `POST /api/devices/push-token`, `registerNativePushNotifications()` bridge, and optional `profiles: ["geo"]` (`osrm` + `nominatim`) in `infra/docker-compose.yml`. Verified live. |
| `2026-12-26` | Missing subscription expiry lifecycle, bulk vehicle update & AIS-140 cert photos/KYC | Added IST subscription expiry pass in `scheduler.ts`, `PATCH /api/vehicles/bulk-update` (registered before `/vehicles/:id`), PAN + Aadhaar last-4 + max-4 fitment photo upload/preview (`FitmentCertSchema` + `DealerHubView.tsx`), and expanded `EN/HI/TA` `i18n.ts`. Verified live (`12/12 PASS`). |
| `2026-12-26` | Production `next build` unverified | Stopped dev server cleanly and ran `npm run build --workspace=@vandetrack/web` → exit `0`, `5/5` static pages built cleanly. |
| `2026-12-26` | Pre-existing invalid test records (`drv-9c573f5c`, `cal-fda3d93e`) | Removed cleanly from `apps/api/data/vandetrack-store.json` while API stopped and verified absent via `/api/bootstrap`. |
| `2026-12-26` | Outdated `HANDOFF.md` & `AGENTS.md` | Rewrote `HANDOFF.md` (removed Teltonika/TK103, updated state & build commands) and updated `AGENTS.md` with honest Postgres note and permanent `HONEST-GAPS.md` auto-tracking rule. |
| `2026-12-26` | Reports math drift (`₹5.43/km` vs live km), missing 13th chart bar, EV fuel inclusion & fuel first-fix/slosh drift | Replaced stale `phase3` fetch with live `useMemo` calculation in `ReportsView.tsx` synced with `scopedVehicles`/`expenses`/`tolls`; removed `.slice(0, 12)` and added dual Y-axes + live `<tfoot>` totals row; excluded EVs from fuel totals in `integrations.ts`; guarded `kpiMath.ts` against `0L→150L` boot fills, `<0.15L` slosh noise, and `<0.5L` absurd mileage ratios. Verified `9/9` regression tests + live exact reconciliation (`2496.2 km`, `₹12680`, `₹5.08/km`). |
