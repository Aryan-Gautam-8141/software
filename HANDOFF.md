# VandeTrack — Cross-Device & Cross-Account Handoff Guide

Welcome back! Everything from our previous session (including all 3 planning & audit artifacts that normally live outside the workspace) has been saved inside this Git repository so you can resume seamlessly from **any computer and any AI account**.

---

## 1. Where We Paused (Exact Status)

1. **Working Prototype & Android APK Pipeline Built:**
   - **Frontend (`apps/web`):** Next.js 15 + Tailwind + Leaflet (OpenStreetMap + Dark Mode + Satellite) + Recharts + Socket.IO + Capacitor 7 Android wrapper (`apps/web/android`), styled with the official **VandeTrack** theme (`#0e7a3d` Emerald + `#f2790d` Saffron, `Manrope` & `Space Grotesk`, `EN / HI / TA`, Desktop `56px` 8-tab topbar + Mobile 5-tab bottom bar + Offline Demo Fallback).
   - **Backend (`apps/api`):** Express + Socket.IO + Highway GPS Simulator + Direct Multi-Protocol TCP Listener (`:5023` GT06, `:5170` AIS-140, `:5027` Teltonika, `:5001` TK103) + Traccar webhook endpoints.
   - **Infra (`infra/`):** `docker-compose.yml`, `infra/db/001_schema.sql` (PostgreSQL 16 + TimescaleDB + PostGIS), and `infra/traccar/traccar.xml`.
2. **Full Honest Audit Completed:**
   - Read **[docs/02-HONEST-ENGINEERING-ASSESSMENT.md](./docs/02-HONEST-ENGINEERING-ASSESSMENT.md)** — documents **10 live-reproduced P0 bugs** (TCP framing, GT06 ACK serial offset, AIS-140 `DDMM.MMMM` & bypassed alerts/playback, TK103/Teltonika stubs, `traccar.xml` `its.port`, RAM-only storage, missing JWT auth & Zod validation, `GET /api/diagnostics/run` 404 in UI/APK, expired raw-JSON share links, WebSocket URL reconnect, and Android Back button / native file share).
3. **Production Hardening Plan Ready for Your Review (NOT Executed Yet):**
   - Read **[docs/03-PRODUCTION-IMPLEMENTATION-PLAN.md](./docs/03-PRODUCTION-IMPLEMENTATION-PLAN.md)** — this is the exact `/plan` document created right before wrapping up. **No code changes from this plan have been applied yet**, waiting for your review.

---

## 2. Documents Inside `docs/`

| File | Purpose |
|---|---|
| [docs/01-MASTER-SOFTWARE-PLAN.md](./docs/01-MASTER-SOFTWARE-PLAN.md) | Competitor scan (Millitrack, Uffizio/Trakzee, TrackoBit, Fleettrack) + VandeTrack master feature blueprint & 7 Mermaid diagrams |
| [docs/02-HONEST-ENGINEERING-ASSESSMENT.md](./docs/02-HONEST-ENGINEERING-ASSESSMENT.md) | Honest line-by-line code, GPS-to-VPS tunnel, protocol parser, endpoint, UI/UX & APK audit with 10 live test proofs |
| [docs/03-PRODUCTION-IMPLEMENTATION-PLAN.md](./docs/03-PRODUCTION-IMPLEMENTATION-PLAN.md) | **Next step to review & approve:** 5-component production implementation plan + verification suite |
| [AGENTS.md](./AGENTS.md) | Automatic project rules & context for AI coding agents (strictly English, brand tokens, architecture, pause point) |

---

## 3. Setup on Your Next Device (Windows / macOS / Linux)

```bash
# 1. Clone your GitHub repository
git clone <YOUR_GITHUB_REPO_URL> vandetrack
cd vandetrack

# 2. Install monorepo dependencies (Node.js 20+ recommended)
npm install

# 3. Terminal 1 — Start Backend API + Socket.IO + GPS TCP Listeners (port 4000)
npm run dev:api

# 4. Terminal 2 — Start Next.js Web App (port 3000)
npm run dev:web
```

### Optional: Rebuild `VandeTrack.apk` on the New Device
Requires **JDK 17+** and **Android SDK (API 35)**:
- **Windows (PowerShell):** `npm run build:apk` *(auto-detects `JAVA_HOME` and `ANDROID_HOME`)*
- **macOS / Linux:** `bash scripts/build-apk.sh`

---

## 4. Copy-Paste Prompt for Your Next AI Session (Any Account / Any IDE)

Once you open this cloned repository on your new device, paste this exact prompt to resume immediately:

```text
Read AGENTS.md, HANDOFF.md, docs/02-HONEST-ENGINEERING-ASSESSMENT.md, and docs/03-PRODUCTION-IMPLEMENTATION-PLAN.md to restore full context of VandeTrack. Communicate strictly in English.

I am resuming from where we paused before reviewing docs/03-PRODUCTION-IMPLEMENTATION-PLAN.md. Briefly confirm you have loaded the context and ask me if I want to modify anything in the implementation plan or proceed with the 4 open decisions.
```

### The 4 Open Decisions Waiting in `docs/03-PRODUCTION-IMPLEMENTATION-PLAN.md`
1. **Execution Scope:** Execute all components end-to-end *(recommended)*, or fix GPS parsers + UI/APK bugs first before adding JWT Login?
2. **Local Persistence:** Use an atomic local disk store (`apps/api/data/vandetrack-store.json`) when `DATABASE_URL` is unset alongside full PostgreSQL/TimescaleDB/PostGIS support *(recommended)*, or connect directly to a remote Postgres URL?
3. **First Physical GPS Tracker & Tunnel:** Which tracker model are you connecting first (`Concox/GT06`, `AIS-140 / VT-140`, `Teltonika`, or `TK103`), and via a **Cloud VPS Static IP** or **router port-forwarding**?
4. **Demo Simulator:** Keep simulator ON in dev with automatic per-vehicle pause when real GPS packets arrive *(recommended)*, or OFF by default?
