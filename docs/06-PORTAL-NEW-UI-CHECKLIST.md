> **Reference copy imported 2026-12-30** from `devrana778410-arch/vandetrack-portal@5844f37`. Written for the portal's Vite/SSE + feature-flag rollout (`new_ui_rollout`, private Ops portal on :3001); this repo's Next.js/Socket.IO stack differs — reuse the principles (kill switches, error boundaries, lazy tabs), not the literal wiring. Integration plan: `docs/07-PORTAL-TO-SOFTWARE-INTEGRATION.md`.

# New UI (`incoming-ui/`) Mandatory Platform Wiring Checklist

When activating the staged new VandeTrack UI from `incoming-ui/` (`E:\SOFTWARE\apps\web`) into `src/`, **every reliability, performance, observability, error-tracking, and feature-flag system already built into `vandetrack-portal` MUST remain wired end-to-end.**

Never replace or bypass these shared platform modules — reuse them directly.

---

## 1. Safe Rollout & Instant Rollback (`new_ui_rollout` Feature Flag)

- Use the already-seeded **`new_ui_rollout`** feature flag (`GET /api/flags` -> `flags.new_ui_rollout`) inside `src/App.tsx`:
  - Keep `PortalShell` (classic UI) and `NewPortalShell` (new UI) both behind `React.lazy()`.
  - Start with `new_ui_rollout` at `enabled: true, rolloutPct: 0, allowUsers: ["ddrindia"]` so only admin accounts see the new UI first.
  - Roll out gradually (`25% -> 50% -> 100%`) from **Settings → Feature Flags**.
  - If any user hits a critical bug, flip `new_ui_rollout` **OFF** (or set `FF_NEW_UI_ROLLOUT=0` in `/opt/vandetrack.env`) to revert every user to the proven classic UI in <1 second without redeploying!

---

## 2. Feature Flags & Instant Kill Switches (Public/Private Isolation)

- **STRICT SECURITY RULE:** NEVER add `FeatureFlagsPage`, `ErrorTrackingPage`, `GPS Server & Ports` diagnostics, raw logs, or Prometheus metrics into the public customer portal (`dist/`, port `3000`). All management UIs live strictly in the separate **Private Maintenance Portal** (`src/ops/` → `dist-ops/`, `127.0.0.1:3001`, separate `vt_ops_session` auth).
- **Shared customer-safe modules (reuse verbatim in the new UI):**
  - `src/utils/featureFlagStore.ts`
  - `src/utils/featureFlags.tsx` (`FeatureFlagsProvider`, `useFeatureFlag`, `refreshFeatureFlags`)
- **Required wiring in new UI (port `3000`):**
  1. Wrap the authenticated new UI shell in `<FeatureFlagsProvider>`.
  2. In the new UI's SSE listener (`/api/stream`), handle `feature_flags_update` by calling `refreshFeatureFlags()` so flag toggles flipped on private port `3001` propagate live to all customers without reload.
  3. Gate high-risk features with `useFeatureFlag(...)`:
     - `smooth_marker_glide` -> `LiveMap` & route playback `MarkerGlideController` (snap immediately if OFF)
     - `live_sse_stream` -> SSE connection in `VandeTrackApp` (fall back to 15s HTTP polling if OFF)
     - `marker_clustering` -> Leaflet cluster group vs raw `L.layerGroup()`
     - `export_pdf_excel` -> Hide/disable PDF/Excel/CSV export buttons if OFF
     - `two_way_tcp_commands` -> Backend already enforces `503 FEATURE_DISABLED`; show clear banner in Immobilizer / Command modals if disabled
     - `client_error_reporting` -> Already honored automatically inside `src/utils/errorReporter.ts`

---

## 3. Proactive Error Tracking & Crash Recovery (Silent Customer Intake)

- **Shared customer-safe modules (reuse verbatim):**
  - `src/utils/errorReporter.ts` (`installGlobalErrorHandlers`, `reportClientError`, `addBreadcrumb`)
  - `src/components/ErrorBoundary.tsx`
- **Required wiring in new UI:**
  1. Keep `installGlobalErrorHandlers()` and root `<ErrorBoundary scope="root">` in `src/main.tsx`.
  2. Wrap the active tab/view outlet inside `<ErrorBoundary key={activeTab} scope="route">` so one broken tab never crashes the whole app.
  3. Call `addBreadcrumb('nav', ...)` on every tab/view switch.
  4. Ensure `src/lib/api.ts` (the new UI's fetch helper) silently reports `5xx` responses (with `X-Trace-Id`, skipping `FEATURE_DISABLED` and `/api/errors/report`) and network errors to write-only `POST /api/errors/report`.
  5. Do **NOT** render internal error counts, stack traces, or `error_issue` SSE banners in the public customer UI — those live strictly in the Private Maintenance Portal (`127.0.0.1:3001`).

---

## 4. Per-Page Code Splitting (Keep First Page Light)

- Keep `src/App.tsx` minimal (`React` + `apiFetch` + `lazy()` for `LoginPage`, classic `PortalShell`, and `NewPortalShell`).
- Lazy-load every new UI tab/view (`LiveMap`, `VehiclesView`, `AlertsView`, `GeofencesView`, `ReportsView`, `DriversAndDocsView`, `DealerHubView`, `AccountAndDiagView`) and heavy vendors (`leaflet` + Leaflet CSS, `recharts`, `xlsx`, `jspdf`).
- Keep `vite.config.ts` (`dist/`) completely separate from `vite.ops.config.ts` (`dist-ops/`) so zero Ops UI code ships to public port `3000`.
- **Release gate:** After `npm run build`, inspect `dist/index.html` and verify **only** `index-*.js`, `react-core-*.js`, and base CSS are preloaded on Login.

---

## 5. Observability, Tracing, p95 Latency & Smooth Gliding

- **Backend stays untouched & active:** Structured JSON logging (`server/obs/logger.js`), OpenTelemetry HTTP + GPS TCP spans (`server/obs/tracing.js`), p50/p95/p99 API latency monitor (`server/obs/latency.js`), and the Private Maintenance Portal (`server/opsServer.js` on `127.0.0.1:3001`).
- Ensure all new `/api/ui/*` routes mount inside Express **after** `observabilityMiddleware` and **before** `errorMiddleware` so every new endpoint automatically gets OpenTelemetry spans, `X-Trace-Id`, p95 latency tracking, and 5xx error capture — visible strictly on the private `:3001` Ops portal!
- Do **NOT** expose raw GPS packets, server TCP ports, or internal diagnostics to customer accounts in `AccountAndDiagView` on port `3000`; keep hardware diagnostics in the private `:3001` Maintenance Portal.
- Port `src/utils/markerGlide.ts` into the new UI's `LiveMap` (gated by `smooth_marker_glide`) so live vehicles glide at 60 fps instead of jumping.
- **UTP (TheLiveTrack) Status Badge:** Preserve the read-only `utp_status` pill (`UTP Live` / `UTP Synced` / `UTP Pending`) on vehicles in `VehiclesView` while keeping all UTP tokens, vendor codes, approval toggles, and delivery logs strictly inside the Private Maintenance Portal (`127.0.0.1:3001`).

---

## 6. Mandatory Pre-Deploy Verification Gate

Before pushing or deploying the new UI to VPS (`87.232.72.155`):
1. `npx tsc --noEmit` exits `0`.
2. `npm run build` exits `0` with zero `> 500 kB` chunk warnings and clean `dist/index.html`.
3. `npm test` (`tests/verify_mechanics.mjs` + `tests/integration.mjs`) passes 100%, extended to cover `/api/ui/bootstrap` and the `new_ui_rollout` flag.
4. Deploy **only** via `scripts/deploy-with-rollback.sh` so any failed `/api/health` check rolls back automatically.
