# Portal → Software Integration Plan (2026-12-30)

Source of truth for merging the live-trained `vandetrack-portal` monolith into this repo.
Owner instruction (2026-12-30): *"use whatever is best and most reliable"* — staged transfer,
nothing wholesale-overwritten, every phase build+test verified before merge.

## Source & target at a glance

| | Source: `devrana778410-arch/vandetrack-portal@5844f37` | Target: this repo (`ddrchromebook-tech/software`) |
|---|---|---|
| Architecture | Monolith: Vite React SPA (`src/`, classic `PortalShell` + canary `src/new-ui/`) + Express 5 JS server (`server/`) + SQLite (`node:sqlite`, Node 24) + SSE | Monorepo: Next.js 15 web (`apps/web`) + TypeScript Express API (`apps/api`) + Socket.IO + Postgres JSONB snapshot / local JSON |
| GPS protocols | AIS-140, GT06/BR-06, **Teltonika Codec 8/8E (:8501)**, **Coban/TK-103 (:8787/:8800)**, iTRI/Cantrack/Bofan/SeeWorld/EV-02 on 15+ ports | AIS-140 (:5170) + GT06 (:5023) only |
| Ops | Private Ops Portal (:3001): OpenTelemetry, p95 latency, error tracking, feature flags, health watchdog (`server/obs/`) | `GET /api/ops/preflight` only |
| Deployment | Single Docker image, `deploy-with-rollback.sh`, SQLite volume backups, VPS runbook (battle-tested on `87.232.72.155`) | Compose (Timescale/PostGIS/Redis/Traccar/Caddy), `scripts/deploy-vps.sh` |
| Tests | `tests/verify_mechanics.mjs` + `tests/integration.mjs` — **verified passing 2026-12-30 on Node 24** | 20 regression tests on `main` (+2 via `fix/audit-2026-12-30`: clean boot, fail-fast secrets) |
| UI state | Classic UI for customers; new UI behind `new_ui_rollout` flag for `ddrindia` only; latest commit `5844f37` = mobile nav / slide-up drawer / contrast fixes | New UI for everyone; no feature-flag layer |
| `incoming-ui/` | Staged **older snapshot** of this repo's Next UI (missing `LoginView`, `VehicleAddWizard`, `nativeBridge`, `theme`, `validation`) — superseded by `src/new-ui/` + `apps/web`, do not merge it | — |

Relationship: two parallel implementations of the same product. The portal kept serving the
live VPS (`app.vandetrack.com` HTTP 200) while this repo was rewritten. Neither is a superset
of the other, so integration = **selective ports with tests**, never a blind copy.

## Phase 1 — Preserve & carry over (DONE on `feat/portal-transfer-2026-12-30`)

Non-conflicting, zero-build-impact transfers:

- **Vehicle sprites + login artwork** → `apps/web/public/assets/` (35 sprites `vehicles/*.png`,
  `login_bg.jpg`, `vandetrack_login_bg.png`, login/sidebar logos). Not wired into UI yet —
  Phase 3 uses them.
- **Ops scripts** → `scripts/portal-ops/` (`deploy-with-rollback.sh`,
  `vps-health-watchdog.sh`, `install-health-watchdog.sh`, `setup-https-caddy.sh`,
  `fix-ubuntu-vnc-tty1.sh`) with adaptation warnings in that folder's README.
  They target the portal's single-container/SQLite layout — adapt concepts (backup-before-swap,
  health-gated rollback, watchdog) to `infra/` compose, do not run verbatim.
- **Ops knowledge docs** → `docs/05-PORTAL-VPS-RUNBOOK.md` (QEMU/noVNC tty1 freeze fix,
  SQLite diagnostics, rollback workflow) and `docs/06-PORTAL-NEW-UI-CHECKLIST.md`
  (feature-flag kill switches, private-vs-public portal isolation, error tracking wiring),
  each with a reference-copy header.

## Phase 2 — Backend logic ports (next, dedicated branches, one protocol/feature at a time)

Do **not** rush these into the listener pipeline without device-level tests per protocol:

1. **Teltonika Codec 8/8E parser** — port `parseTeltonikaBinary` + IO reader
   (`vandetrack-portal:server/gps/parsers.js` ≈ lines 449–553, framing ≈ 574–655)
   into `apps/api/src/services/protocolParsers.ts` as `parseTeltonikaFrame` +
   `extractTeltonikaFrames`; extend `SupportedProtocol`, `TelemetryInput.protocol`,
   listener spec `:8501` (`TELTONIKA_PORT`), `getListenerInfo()`.
   Teltonika AVL has no IMEI inside data packets (IMEI arrives in the handshake packet) —
   reuse the existing `sessionImei` pattern. Downlink SMS commands stay honestly
   `sent:false` until implemented. Add binary-builder unit tests + live-TCP loopback test
   mirroring regression test #8.
2. **Coban / TK-103 parser** — port `parseCobanTk103` (portal parsers ≈ lines 254–295):
   `##,imei:…;` → `LOAD`, heartbeat → `ON`, `imei:…,tracker,…` location with knots→km/h.
   Framing is `;`-terminated ASCII without newlines in many firmwares — needs a dedicated
   `extractSemicolonFrames` splitter, **not** `extractLineFrames`. Listener `:8787` (`TK103_PORT`).
3. **Vehicle-schema coherence** — `CreateVehicleSchema`/`CreateDeviceStockSchema` currently
   enforce AIS-140↔GT06 coherence and reject Teltonika/TK103 device types. Porting listeners
   without schema + wizard support leaves devices un-onboardable; update schemas, stock API,
   and `VehicleAddWizard` device-type options in the same phase, with guard tests.
4. **AGENTS.md rule conflict to resolve explicitly:** this repo's permanent rule says
   *"Zero Teltonika/TK103"*, the portal (and possibly live customer devices) use them.
   Owner delegated *"whatever is best and reliable"* (2026-12-30). Recommendation: keep
   AIS-140/GT06 as primary/certified paths, add Teltonika/TK103 as **optional extra
   listeners** (env-gated like `ENABLE_DIRECT_TCP_LISTENER`), and amend the AGENTS rule
   to "AIS-140 + GT06 primary; Teltonika/TK103 optional-compat" when Phase 2 lands.
5. **UTP forwarder** (`server/gps/utpForwarder.js`, FIFO retry, keep-alive, IPv4 DNS force) —
   valuable if TheLiveTrack forwarding is still required; port as a best-effort outbound
   service behind env config, never blocking ingest. Decision needed with owner.
6. **GT06 history repair / trip-gap merging** (`server/db/repair.js`, portal commits
   `8615802`/`f584026`) — portal is SQLite-history-specific; the portable concept is
   stop-gap merging + repair thresholds. Land together with the Timescale TEXT-hypertable
   work (HONEST-GAPS #7), not before.
7. **Stationary-drift suppression** — portal `ingest.js` ignores sub-threshold movement
   (`0.005 km` moving / `0.05 km` stationary) before odometer increments. This repo already
   rejects `(0,0)` and >250 km/h-implied teleports; add the jitter threshold inside
   `applyTelemetryKpis` only with a dedicated test so KPIs don't regress.

## Phase 3 — UI port (after backend API parity)

- Port latest portal mobile fixes (`5844f37`: phone navigation, slide-up map drawer,
  button contrast, responsive modals) into `apps/web` components — mapping carefully:
  portal new-ui is Vite+SSE, this repo is Next+Socket.IO, so port **behaviour/CSS**, not files.
- Wire the transferred vehicle sprites into `LiveMap` marker icons (portal `VehicleIcon.tsx`
  is the reference) behind the existing map rendering; keep current div-marker fallback.
- Feature-flag layer (`new_ui_rollout`, `smooth_marker_glide`, `live_sse_stream`,
  `marker_clustering`, `export_pdf_excel`, `two_way_tcp_commands`) — port the
  `FeatureFlagsProvider` pattern from `docs/06` only if gradual rollouts are wanted here.

## Phase 4 — Ops portal (optional, larger)

Portal's private Ops Portal (`src/ops/`, `server/opsServer.js` :3001, `server/obs/*`:
OpenTelemetry spans, p50/p95/p99 latency, error tracker) has no equivalent here beyond
`/api/ops/preflight`. Porting it means a separate ops surface + auth — schedule only if
single-VPS operational visibility is required before the Timescale migration.

## Verification gates (every phase)

1. `npm run build --workspace=@vandetrack/api` + `node --test apps/api/dist/__tests__/regression.test.js`
2. `npx tsc --noEmit` (web) + `npm run build --workspace=@vandetrack/web`
3. Portal-origin logic additionally cross-checked against portal tests
   (`verify_mechanics.mjs` / `integration.mjs` on Node 24) before porting.
4. Push only via feature branches with the deploy key; `main` merges via reviewed PRs.

## Known live-state facts (2026-12-30)

- `app.vandetrack.com` HTTP 200 (portal frontend serving), `api.vandetrack.com` TLS-failing,
  `gps.vandetrack.com` DNS → `87.232.72.155`. Direct VPS ports 3000/4000/8082 time out externally.
- No SSH key is yet authorized on the VPS for this agent (`arena-agent-vps-readonly` keypair was
  generated in the agent sandbox; its public half must be added to VPS `authorized_keys` by the
  owner before any server-side inspection). Portal code in this repo's history is therefore the
  source for transfer, not the live server filesystem.
