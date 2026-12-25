# VandeTrack Production Hardening & Bug-Fix Implementation Plan

## Goal Description

Transform VandeTrack from an in-memory interactive prototype into a **reliable, secure, persistent, hardware-ready GPS Tracking & Fleet Management software suite** across the Node.js Backend (`apps/api`), Next.js Web Portal (`apps/web`), Capacitor Android APK (`VandeTrack.apk`), and VPS Docker/Traccar Stack (`infra/`).

This plan directly eliminates every P0–P2 bug proven in [software_assessment_report.md](./02-HONEST-ENGINEERING-ASSESSMENT.md), unifies the real-hardware GPS ingestion pipeline with the alert/playback/odometer engine, adds authentication + input validation + durable storage, fixes dead/placebo UI controls and Android APK gaps, and provides a secure GPS ↔ Cloud VPS tunnel architecture.

```mermaid
flowchart LR
    subgraph Field["Real GPS Trackers (4G M2M SIM)"]
        GT["GT06 / Concox (:5023)"]
        AIS["AIS-140 / NavIC (:5170 / :5179)"]
        TEL["Teltonika Codec 8/8E (:5027)"]
        TK["TK103 (:5001)"]
    end

    subgraph VPS["Hardened Cloud VPS (Static Public IPv4)"]
        FW["Firewall: Only 80/443 + GPS TCP Ports\n(Postgres & Redis internal-only)"]
        CAD["Caddy Reverse Proxy\nAuto HTTPS + WSS"]
        ING["GPS Ingestion\n1. Framed Direct TCP + Outbound Socket Map\n2. Fixed Traccar v6 (its.port, forward.type=json)"]
        PIPE["Unified ingestTelemetry() Engine\nOdometer + Playback + 15+ Transition Alerts\n+ AIS-140 Dual-IP + Simulator Auto-Pause"]
        AUTH["JWT Auth + RBAC Guard + Zod Schemas\n+ Real Server-Side Immobilizer PIN/OTP"]
        STORE["Durable Storage Adapter\nLocal Disk Snapshot (No-Docker Dev)\nOR PostgreSQL + TimescaleDB + PostGIS (RLS Policies)"]
    end

    subgraph Apps["Verified Clients"]
        WEB["Next.js Web App + Public /share Map View\nIn-place Markers, Clustering, Map Draw Geofences"]
        APK["VandeTrack.apk (Capacitor 7)\nBack-Button Handler, Native CSV/Share,\nDynamic Socket Reconnect, Clean Offline Queue"]
    end

    GT & AIS & TEL & TK -->|"Raw TCP"| FW --> ING --> PIPE --> STORE
    APPS_REQ["HTTPS REST + WSS"] <--> CAD <--> AUTH <--> STORE
    WEB & APK <--> APPS_REQ
```

---

## User Review Required

> [!IMPORTANT]
> **Authentication & Protected Endpoints (Breaking Change for Unauthenticated Scripts):**
> Adding real JWT authentication means mutating API endpoints (`/api/vehicles`, `/api/vehicles/:id/immobilize`, `/api/coins/transfer`, `/api/wallet/recharge`, `/api/geofences`, etc.) will require an `Authorization: Bearer <token>` header. Public endpoints will be strictly limited to `/api/health`, `/api/auth/login`, `/api/public/share/:token`, and secret-authenticated `/api/webhooks/traccar/*`. Default local bootstrap credentials (`admin@vandetrack.com` / configurable via `.env`) and a clean Login screen (with instant 1-tap Demo Admin Sign-In in `development` mode) will be added.

> [!WARNING]
> **Real Immobilizer Safety PIN & Non-Optimistic Locking:**
> Currently, any 4 characters lock a vehicle and the UI marks `immobilized = true` even when hardware delivery fails. Under this plan, Immobilizer verifies a real server-side 4–6 digit safety PIN/OTP per user/tenant, checks `speed < 5 km/h`, dispatches over the active tracker TCP socket (or Traccar with numeric `traccarDeviceId`), and marks `PENDING_ACK` rather than falsely claiming `LOCKED` if the tracker is unreachable.

> [!CAUTION]
> **Docker Database & Redis Port Lockdown:**
> `infra/docker-compose.yml` will remove public host port bindings (`5432:5432` and `6379:6379`) so PostgreSQL and Redis are reachable **only** inside the internal Docker bridge network (or `127.0.0.1` via SSH tunnel). Leaving them bound to `0.0.0.0` on a public VPS exposes the database and cache to automated internet attacks.

---

## Open Questions

> [!IMPORTANT]
> Please confirm these 4 quick choices before execution begins:
> 1. **Execution Scope:** Should we execute **all 3 Milestones end-to-end** (recommended), or execute **Milestone 1 (GPS Parsers & Pipeline) + Milestone 3 (UI/UX & APK fixes)** first before adding Login/Auth screens in Milestone 2?
> 2. **Local Storage Mode (Since Docker is not installed on this Windows PC):** While keeping full PostgreSQL/TimescaleDB/PostGIS SQL + repository support for VPS deployment, should local non-Docker runs persist state to a **local atomic JSON/SQLite database file** (`apps/api/data/vandetrack-store.json`) so registered vehicles, geofences, coins, and telemetry survive server restarts immediately?
> 3. **GPS Hardware Target First:** Which physical GPS tracker model are you connecting first (e.g., **Concox/GT06**, **VandeTrack VT-140 / AIS-140**, **Teltonika FMB**, or **TK103**), and will you test it first on a **Cloud VPS Static IP** or via **router port-forwarding** to this PC?
> 4. **Demo Simulator Behavior:** Should the highway simulator be **enabled by default** (auto-pausing individually for any vehicle the moment a real GPS packet arrives for its IMEI), or **off by default** (`ENABLE_SIMULATOR=false`) so only real vehicles move?

---

## Proposed Changes

### Component 1: GPS TCP Stream Framing, Byte-Accurate Protocol Parsers & Outbound Socket Registry

Fixes all protocol bugs proven in live testing (`GT06` wrong serial byte index, missing `0x7979` & CRC check; `AIS-140` `DDMM.MMMM` off-Earth coordinates, `L` vs `H` packets, missing dual-IP forward; `TK103` & `Teltonika` unparsed coordinates and missing Teltonika 4-byte record-count ACK; missing TCP packet framing; hardcoded `5023` SMS string; VirtualBox IP sorting).

#### [NEW] [protocolParsers.ts](../apps/api/src/services/protocolParsers.ts)
Pure, unit-testable binary/ASCII framing and decoding module for all 4 hardware protocols:
- **Per-Socket Stream Accumulator (64 KB max buffer + 5 min idle socket timeout):**
  - `extractGt06Frames(buffer)`: Handles split packets and multi-packet bursts for both `0x78 0x78` (1-byte length) and `0x79 0x79` (2-byte length) frames terminated by `0x0D 0x0A`.
  - `extractLineFrames(buffer)`: Splits newline / semicolon / `$` delimited `AIS-140` and `TK103` streams cleanly.
  - `extractTeltonikaFrames(buffer)`: Handles the initial 17-byte IMEI frame (`0x00 0x0F <15-digit ASCII>`) followed by length-prefixed Codec 8 (`0x08`) and Codec 8 Extended (`0x8E`) AVL frames (`[4 zero bytes][4-byte data length][payload][4-byte CRC-16]`).
- **GT06 Fix (Exact Byte Math):**
  ```ts
  // For 0x78 0x78: header=2, lenField=1 -> frame total = 2 + 1 + len + 2
  // Serial is 2 bytes BEFORE the 2 CRC bytes:
  const headerLen = is7979 ? 4 : 3; // 2 start + (2 or 1) length bytes
  const serialOffset = headerLen + pktLen - 4;
  const crcOffset = headerLen + pktLen - 2;
  const computedCrc = crcItu(frame.subarray(2, crcOffset));
  const receivedCrc = frame.readUInt16BE(crcOffset);
  if (computedCrc !== receivedCrc) return { valid: false, reason: 'bad_crc' };
  ```
  - Properly extracts 15-digit BCD IMEI (`imeiHex.slice(-15)`), checks GPS positioned bit `(courseStatus & 0x1000) !== 0`, rejects `(0, 0)`, decodes `0x16`/`0x26` Alarm bytes (`SOS`, `Power Cut`, `Vibration`, `Overspeed`) and `0x22` ACC/Ignition byte, and sends ACKs with the **exact serial bytes**.
- **AIS-140 / NMEA Fix:**
  - Auto-detects decimal degrees (`26.92550`) vs NMEA `DDMM.MMMM` (`2655.5300` → `26 + 55.53/60 = 26.9255°`) when `abs(val) > 90` (lat) or `> 180` (lng) or `DDMM.` pattern matches:
    ```ts
    export function parseCoord(raw: string, dir: string, maxDeg: 90 | 180): number | null {
      const num = Number(raw);
      if (!Number.isFinite(num) || num === 0) return null;
      let deg = num;
      if (num > maxDeg || /^\d{4,5}\.\d+$/.test(raw)) {
        const whole = Math.floor(num / 100);
        const mins = num - whole * 100;
        deg = whole + mins / 60;
      }
      if (deg < 0 || deg > maxDeg) return null;
      return Number((deg * (dir === 'S' || dir === 'W' ? -1 : 1)).toFixed(6));
    }
    ```
  - Parses GPS fix flag (`1`/`A`), `L` (Live) vs `H` (History — appended to history/DB without overwriting newer `lastUpdate`), UTC fix timestamp, heading, satellites, external voltage, ignition, main-power status, and `*HH` XOR checksum when present.
- **TK103 Full Coordinate Parser:**
  - Parses `imei:<15>,tracker,<time>,,F,<utc>,A,<lat>,<N/S>,<lng>,<E/W>,<speedKnots>,<heading>` (converts `DDMM.MMMM` and knots → km/h, handles `help me` → SOS alarm, `low battery`, `stockade`, `move`).
- **Teltonika Codec 8 / 8E Parser + Mandatory 4-Byte ACK:**
  - Parses timestamp (`UInt64BE` ms), priority, `lng` (`Int32BE / 1e7`), `lat` (`Int32BE / 1e7`), altitude, angle, satellites, speed (`UInt16BE`), and responds with `Buffer.alloc(4)` writing `writeUInt32BE(recordCount, 0)` so real Teltonika trackers commit their flash buffer cleanly.

#### [MODIFY] [tcpListener.ts](../apps/api/src/services/tcpListener.ts)
- Replace raw `socket.on('data')` single-chunk parsing with `protocolParsers.ts` stream framers + `socket.setTimeout(300_000)`.
- Maintain `activeDeviceSockets = new Map<string, { protocol: string; socket: net.Socket }>()` so remote engine cut/restore commands can be pushed directly down open GT06/TK103 TCP connections when Traccar is disabled.
- Record unknown IMEIs in `unregisteredDevices` (exposed via `GET /api/gps/unregistered`) so dealers can onboard newly powered trackers in 1 click.
- Fix `getLanAddresses()` to **deprioritize VirtualBox/VMware/Hyper-V/WSL adapters** (`192.168.56.*`, `vEthernet`, `VirtualBox`) and rank physical `Wi-Fi` / `Ethernet` first.
- Fix `smsConfigExamples` to interpolate `${config.gt06Port}`, `${config.ais140Port}`, `${config.teltonikaPort}`, `${config.tk103Port}` dynamically instead of hardcoding `5023`.

---

### Component 2: Unified Telemetry Pipeline, Real State-Transition Alert Engine & Traccar Integration

Fixes the split-brain defect where `simulator.ts` ran alerts/playback/odometer while real GPS packets (`tcpListener.ts` and `/webhooks/traccar/position`) bypassed all three.

#### [NEW] [telemetryPipeline.ts](../apps/api/src/services/telemetryPipeline.ts)
Single authoritative function `ingestTelemetry(io, input)` invoked by **Direct TCP**, **Traccar Webhooks**, and **Simulator**:
1. Validates coordinate range (`lat ∈ [-90, 90]`, `lng ∈ [-180, 180]`, rejects `(0, 0)` Null Island and impossible teleport jumps `> 250 km/h` unless device reset).
2. If `input.source === 'HARDWARE' | 'TRACCAR'`, sets `vehicle.hasRealHardwareStream = true` so `simulator.ts` **immediately stops overwriting that vehicle**.
3. For `isHistory === false` (or newer `fixTime`): computes delta distance (`haversineMeters`), increments `odometerKm` and `todayKm`, tracks `maxSpeedKmph`, updates moving/idle/parked transitions & `stopsCount`, updates `geofenceRelative` label (and reverse-geocode grid cache), and appends to `playbackHistory`.
4. Triggers `forwardAis140DualIp()` for `isAis140` vehicles regardless of whether packet came via Direct TCP or Traccar.
5. Evaluates **all transition + threshold alerts** and persists position + alerts to the Storage Repository.

#### [MODIFY] [alerts.ts](../apps/api/src/services/alerts.ts)
Upgrade `evaluateAlertRulesForVehicle()` with previous-state tracking (`prevVehicleStateMap`) so real transitions fire accurately:
- **State-Transition Events:** `Ignition On`, `Ignition Off`, `GeoFence In`, `GeoFence Out`, `Geofence Exit Without Trip`, `AC Change`, `Door Open`, `Unreachable / Offline` (via periodic watchdog).
- **Security & Hardware Events:** `Panic / SOS On`, `Power Cut` / `Battery Disconnect` (`externalVoltage < 5V` while previously `> 9V`, or protocol alarm flag), `Safe Parking Violation` (movement or `ignition=true` while `safeParking.enabled` or inside scheduled window!), `Towing Alert` (`speed > 5` while `ignition === false`), `Jamming Alert`.
- **Threshold Events:** `Overspeed`, `Idle` (engine ON + speed `0` > threshold minutes), `Temperature Breach`, `Fuel Drop / Theft`, `Harsh Braking` (speed delta `> 18 km/h/s`), `Over Drive Daily Distance`, `Document Expiry`.
- Respect `tripFilter` (`ON_TRIP` / `OFF_TRIP`) and debit `alertWalletInr` when paid channels (`SMS` / `WHATSAPP`) are dispatched (with pluggable webhook/HTTP dispatchers when `MSG91_AUTH_KEY` / `WHATSAPP_API_TOKEN` / `FCM_PROJECT_ID` are set in `.env`).

#### [MODIFY] [simulator.ts](../apps/api/src/services/simulator.ts)
- Respect `config.simulatorEnabled` (`ENABLE_SIMULATOR`, default `true` in dev) and skip any vehicle where `v.hasRealHardwareStream === true`.
- Route simulated ticks through `ingestTelemetry()` so simulation and hardware share 100% identical code paths.

#### [MODIFY] [traccar.ts](../apps/api/src/services/traccar.ts)
- Fix `sendTraccarCommand(vehicle, commandType, customData)` to include `deviceId: vehicle.traccarDeviceId` (looking up by `uniqueId === vehicle.imei` via `GET /api/devices?uniqueId=...` if not cached yet):
  ```diff
        body: JSON.stringify({
  +       deviceId,
          type: commandType,
          attributes: customData ? { data: customData } : {},
        }),
  ```
- Add `syncDeviceToTraccar(vehicle)` helper so registering a vehicle in VandeTrack auto-provisions its `uniqueId` (IMEI) in Traccar when `TRACCAR_ENABLED=true`.

---

### Component 3: Persistence, Authentication, RBAC & API Security/Validation

Fixes 100% RAM data loss, missing PostgreSQL RLS policies, unauthenticated endpoints, negative wallet exploit, fake Immobilizer OTP, broken Share Links, and missing Zod validation.

#### [NEW] [repository.ts](../apps/api/src/store/repository.ts) & [MODIFY] [db.ts](../apps/api/src/store/db.ts)
Dual-mode durable storage layer:
- **Mode 1 (`DATABASE_URL` unset — Zero-Docker Local Windows Mode):** Loads initial seed once, then persists all mutations (vehicles, geofences, POIs, alerts, rules, wallets, transactions, invoices, jobsheets, fitment certs, settings, share links, rolling positions) atomically via debounced write-ahead temp-file swap to `apps/api/data/vandetrack-store.json` (`gitignored`). Server restarts retain 100% of user data.
- **Mode 2 (`DATABASE_URL` set — Production VPS Mode):** Executes parameterized SQL queries against PostgreSQL + TimescaleDB + PostGIS within a `SET LOCAL app.current_tenant_id = $1` transaction wrapper.

#### [MODIFY] [001_schema.sql](../infra/db/001_schema.sql)
Add explicit tenant-hierarchy `CREATE POLICY` statements for every RLS-enabled table so non-superuser app queries work securely instead of being default-denied:
```sql
CREATE OR REPLACE FUNCTION is_tenant_accessible(target_tenant UUID) RETURNS BOOLEAN AS $$
  WITH RECURSIVE tree AS (
    SELECT id FROM tenants WHERE id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
    UNION ALL
    SELECT t.id FROM tenants t JOIN tree ON t.parent_id = tree.id
  )
  SELECT EXISTS (SELECT 1 FROM tree WHERE id = target_tenant);
$$ LANGUAGE sql STABLE;

CREATE POLICY tenant_isolation_vehicles ON vehicles
  USING (is_tenant_accessible(tenant_id))
  WITH CHECK (is_tenant_accessible(tenant_id));
-- (Repeated for geofences, pois, alerts, alert_rules, invoices, job_sheets, fitment_certificates)
```

#### [NEW] [auth.ts](../apps/api/src/middleware/auth.ts) & [NEW] [schemas.ts](../apps/api/src/routes/schemas.ts)
- **Authentication & Safety PIN:**
  - `POST /api/auth/login` (email/phone + password using `crypto.scryptSync` salted hashes, issuing signed HMAC-SHA256 JWT tokens without needing native C++ addons) + `GET /api/auth/me`.
  - `requireAuth` and `requireAuthority(code)` middleware scoping all queries/mutations to the authenticated user's accessible tenant tree.
  - Per-user hashed **Immobilizer Safety PIN** (default `1234` in dev, changeable in Account Settings; strictly verified via `crypto.timingSafeEqual` — `"aaaa"` will return `403 Invalid Safety PIN`).
- **Zod Schemas (`schemas.ts`):**
  - `CreateVehicleSchema` / `UpdateVehicleSchema`: 15-digit numeric IMEI validation, duplicate `imei` / `regNumber` conflict check (`409 Conflict`).
  - `WalletRechargeSchema`: `z.object({ amountInr: z.number().positive().max(500_000) })` — blocks negative/zero values (`400 Bad Request`).
  - `CoinTransferSchema`: blocks `fromTenantId === toTenantId` and non-integer/negative coin counts.
  - `GeofenceSchema`: requires `points.length >= 3` for `POLYGON`/`RECTANGLE`, `points.length >= 2` for `CORRIDOR`, `radiusM >= 25` for `CIRCLE`.
- **Route Fixes in [api.ts](../apps/api/src/routes/api.ts):**
  - Support **both** `POST` and `GET` on `/api/diagnostics/run` (backward-compatible with existing installed APKs!) and check actual TCP listener bind states.
  - Add `PATCH /api/vehicles/:id` and `DELETE /api/vehicles/:id`.
  - Add `GET/PUT /api/alert-preferences` so `AlertsView` settings actually persist.
  - Fix `/api/vehicles/:id/ping`: verify actual device socket connectivity / last fix age instead of fabricating `lastUpdate = now` on dead trackers!
  - Fix `/api/vehicles/:id/immobilize`: do not mark `v.immobilized = lock` if `result.sent === false` (record `PENDING` / `FAILED` honestly).
  - Fix `/api/public/share/:token`: generate `crypto.randomBytes(16).toString('hex')` tokens, enforce `new Date(link.expiresAt) > new Date()` (`410 Gone` when expired), and point `link.url` to a real visual live-map tracking webpage (`/share?token=...` + HTML map fallback on `/public/share/:token` when `Accept: text/html`)!
  - Enforce `X-Traccar-Secret` on `/api/webhooks/traccar/*` **unconditionally** (even when `TRACCAR_ENABLED=false`).
  - Escape leading `=`, `+`, `-`, `@` in `toCsv()` against Excel formula injection, and add `from`/`to` date filtering to `GET /api/reports/:key` and `GET /api/vehicles/:id/playback`.

---

### Component 4: Frontend UI/UX, Map Engine & Android APK Native Polish

Fixes all dead UI controls, WebSocket stale-URL bug, marker DOM churn, AudioContext leak, missing Polygon/Corridor map drawing, offline mutation crashes, and Android APK Back button / CSV export.

#### [MODIFY] [format.ts](../apps/web/src/lib/format.ts) & [MODIFY] [layout.tsx](../apps/web/src/app/layout.tsx)
- Replace per-alert `new AudioCtx()` in `playAlertBeep()` with a lazy **singleton `AudioContext`** (`resume()` if suspended) — zero context leak.
- Remove `maximumScale: 1` in `layout.tsx` to restore WCAG pinch-to-zoom accessibility.

#### [MODIFY] [api.ts](../apps/web/src/lib/api.ts) & [MODIFY] [VandeTrackApp.tsx](../apps/web/src/components/VandeTrackApp.tsx)
- Store JWT token (`vt_auth_token`), attach `Authorization: Bearer ...` automatically in `apiFetch` & Socket.IO `auth`, and provide a clean `LoginModal` / screen (with 1-click Demo Admin fill in dev).
- Track `apiUrlVersion` state in `VandeTrackApp.tsx`: whenever the user changes the server URL in **Account → App Server Connection**, cleanly `socket.disconnect()` and open a fresh Socket.IO connection to the new server URL!
- Subscribe to `socket.on('gps:raw_packet')` so incoming hardware packets stream live into the **GPS Device TCP Ports & Live Packets** monitor without tab switching.
- Add a 15-second lightweight clock tick so `"44s ago"` freshness badges stay accurate even on parked vehicles.
- Guard all mutations in **Offline Demo Mode**: update local state cleanly with an `"Applied locally (Offline Demo)"` toast instead of throwing unhandled network errors.

#### [MODIFY] [LiveMap.tsx](../apps/web/src/components/LiveMap.tsx) & [MODIFY] [GeofencesView.tsx](../apps/web/src/components/GeofencesView.tsx)
- **In-Place Marker Updates:** Keep persistent `markerMapRef` instances; call `marker.setLatLng([lat, lng])` and update rotation/speed innerHTML in-place instead of calling `group.clearLayers()` every 3 seconds.
- **Real Grid/Distance Clustering:** Make the **Cluster Overview** toggle actually group nearby vehicles within pixel radius at zoom `<= 8` into clickable numeric cluster bubbles that zoom to bounds on click.
- **Interactive Geofence Drawing:** Embed an interactive click-to-draw mini-map inside the `Create GeoFence` modal so `POLYGON`, `RECTANGLE`, and `CORRIDOR` capture real vertex coordinates on the map instead of submitting `points: []`.

#### [MODIFY] [AccountAndDiagView.tsx](../apps/web/src/components/AccountAndDiagView.tsx), [LiveDrawer.tsx](../apps/web/src/components/LiveDrawer.tsx), [AlertsView.tsx](../apps/web/src/components/AlertsView.tsx), [DealerHubView.tsx](../apps/web/src/components/DealerHubView.tsx), [ReportsView.tsx](../apps/web/src/components/ReportsView.tsx)
- `AccountAndDiagView.tsx`: pass `{ method: 'POST' }` to `/api/diagnostics/run`, pick primary Wi-Fi/Ethernet LAN IP (ignoring VirtualBox `192.168.56.*`), add Unregistered IMEI quick-assign list, and allow changing the Immobilizer Safety PIN.
- `LiveDrawer.tsx`: replace hardcoded `'20 Dec'`/`'19 Dec'` pills with dynamic rolling dates (`Today`, `Yesterday`, last 3 dates) and fetch/filter date-scoped trip stats & playback points.
- `AlertsView.tsx` & `DealerHubView.tsx`: wire **Save Alert Preferences** to `PUT /api/alert-preferences`, wire **White-Label Theme** to `PATCH /api/tenants/:id/theme`, and add UI controls to create Enquiries and resolve Support Tickets.
- **Public Share Tracking View (`/share?token=...`):** Render a clean, read-only live map view when opened with `?share=<token>` (compatible with Next.js static export!).

#### [MODIFY] [apps/web/package.json](../apps/web/package.json) & [NEW] [nativeBridge.ts](../apps/web/src/lib/nativeBridge.ts)
- Install `@capacitor/app@7`, `@capacitor/filesystem@7`, and `@capacitor/share@7`:
  - **Android Hardware Back Button:** Close active modal → close Live Drawer / Playback → return from sub-tab to `Vehicles` → only exit app when already at root `Vehicles` tab.
  - **Native CSV / Fitment Certificate Export on APK:** Write CSV / printable HTML-report file to cache via `@capacitor/filesystem` and open the native Android Share sheet (`WhatsApp`, `Gmail`, `Files`, `Print`) via `@capacitor/share` when running inside Capacitor!

---

### Component 5: Hardened Cloud VPS Tunnel, Traccar v6 Fix & Reverse Proxy

Fixes the broken `traccar.xml` and exposed Docker database ports so deploying to any Cloud VPS works safely on the first `docker compose up -d`.

#### [MODIFY] [traccar.xml](../infra/traccar/traccar.xml)
```diff
-  <entry key="config.default">./conf/default.xml</entry>
   <entry key="forward.enable">true</entry>
-  <entry key="forward.json">true</entry>
+  <entry key="forward.type">json</entry>
   <entry key="forward.url">http://api:4000/api/webhooks/traccar/position</entry>
...
   <entry key="gt06.port">5023</entry>
   <entry key="teltonika.port">5027</entry>
   <entry key="gps103.port">5001</entry>
   <entry key="osmand.port">5055</entry>
-  <entry key="ais140.port">5170</entry>
+  <!-- Indian AIS-140 protocol in Traccar v6 is 'its' -->
+  <entry key="its.port">5170</entry>
```

#### [MODIFY] [docker-compose.yml](../infra/docker-compose.yml) & [NEW] [Caddyfile](../infra/Caddyfile)
- Remove public `ports:` from `postgres` and `redis` (internal-only Docker network; optional `127.0.0.1:5432:5432` comment for SSH tunnel debugging).
- Add a lightweight `caddy:2-alpine` service terminating TLS (`80`, `443`) for `app.<domain>` → `web:3000` and `api.<domain>` → `api:4000` (with WebSocket upgrade automatic in Caddy).
- Add `scripts/vps-setup.sh` documenting exact Ubuntu UFW rules (`ufw allow 80,443,5001,5023,5027,5170/tcp`).

---

## Verification Plan

### Automated Tests
1. **Backend Automated Regression Suite (`apps/api/src/__tests__/regression.test.ts` via Node built-in `node --test`):**
   - Verifies all **10 previously failing live reproduction cases**:
     1. `GET` & `POST /api/diagnostics/run` both return `200 OK` with accurate port states.
     2. TCP Stream Framing: split 2-chunk GT06 packet + coalesced 3-packet GT06 burst (`0x7878` and `0x7979`) decode all 4 frames and echo exact **Serial** bytes (`0005`), rejecting corrupted CRCs.
     3. AIS-140 `DDMM.MMMM` (`2655.5300,N,07548.1200,E`) converts to `26.9255, 75.802`, distinguishes `H` vs `L`, triggers `Overspeed` alert rule at `110 km/h`, appends `playbackHistory`, pauses simulator overwrite, and invokes `forwardAis140DualIp`.
     4. TK103 location packet updates vehicle `lat`/`lng`/`speedKmph`.
     5. Teltonika IMEI handshake + Codec 8 AVL frame updates vehicle coordinates and returns the exact **4-byte record-count ACK** (`00000001`).
     6. Unauthenticated mutating calls return `401 Unauthorized`; bogus Immobilizer PIN `"aaaa"` returns `403`; negative wallet recharge `-5000` returns `400`; duplicate IMEI returns `409`.
     7. Expired share link returns `410 Gone`; valid share link serves HTML tracking view to browsers.
     8. Unauthenticated `/api/webhooks/traccar/position` returns `401` even when `TRACCAR_ENABLED=false`.
     9. Local disk persistence: write new vehicle + geofence, reload repository from disk, verify data survives restart.
   - Exact command:
     ```powershell
     cd e:\SOFTWARE
     npm run build:api
     node --test apps/api/dist/__tests__/regression.test.js
     ```
2. **Full Monorepo Production Build & Static Export Check:**
   ```powershell
   cd e:\SOFTWARE
   npm run build
   ```
3. **Android APK Build & Binary Verification (`aapt2` + `apksigner`):**
   ```powershell
   cd e:\SOFTWARE
   npm run build:apk
   C:\Users\PC\AppData\Local\Android\Sdk\build-tools\35.0.0\apksigner.bat verify e:\SOFTWARE\VandeTrack.apk
   ```

### Manual Verification
1. **Web & Share Link Check:** Open `http://localhost:3005`, sign in, click **Account → Run Health Check** (confirm `200 OK` 6/6 checks and Wi-Fi IP `192.168.1.3` ranked first), click **Test Packet** and watch the packet appear live over WebSocket without switching tabs, draw a Polygon geofence on the map, and open a generated **Live Share Link** in a new incognito window to verify the live map page renders (not raw JSON).
2. **Android APK Check:** Install rebuilt `e:\SOFTWARE\VandeTrack.apk` on an Android phone, verify Back button closes modals/drawers instead of exiting the app, test CSV export via the native Android Share sheet, and test **More → App Server Connection** live switching between Wi-Fi server (`http://192.168.1.3:4000`) and Offline Demo Mode.

