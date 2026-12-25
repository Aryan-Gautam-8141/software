# VandeTrack — Honest Engineering Assessment & Architecture Audit

> [!CAUTION]
> **Executive Verdict (100% Honest):**
> Right now, VandeTrack is a **strong, visually polished interactive prototype / demo** — it is **NOT production-ready** for live customer vehicles, real billing, or real 4G SIM GPS hardware yet.
>
> Out of **4 GPS protocols** built into the direct TCP listener, **2 cannot decode coordinates at all** (`TK103`, `Teltonika`), **1 sends a corrupted ACK serial number** (`GT06`), and **1 breaks on standard NMEA `DDMM.MMMM` coordinates + bypasses alerts/playback/dual-IP** (`AIS-140`). In Docker mode, `traccar.xml` uses a **non-existent protocol name (`ais140.port`)** and a **removed config file (`default.xml`)**. On the backend, there is **zero authentication, zero database persistence (100% RAM), and live-verified security/logic exploits** (free wallet tampering, fake OTP immobilizer, non-expiring raw-JSON share links, and a `404` Self-Diagnosis button inside the built APK).

Below is the complete, code-verified and **live-tested** breakdown of every tunnel, parser, endpoint, UI/UX flaw, APK gap, and missing feature.

---

## 1. Live Reproduction Test Results (10 Bugs Confirmed by Code Execution)

All 10 findings below were executed directly against the compiled `apps/api/dist` server and live TCP sockets:

| # | Test Executed | Actual Live Result | Severity |
|---|---|---|---|
| 1 | `GET /api/diagnostics/run` *(what `AccountAndDiagView.tsx:127` sends)* | **`404 Not Found`** (`api.ts:36` only registers `POST`) | **P0** |
| 2 | `POST /api/vehicles/veh-7/immobilize` with fake PIN `"aaaa"` | **`200 OK`** — vehicle locked with any 4 chars (`api.ts:230`) | **P0** |
| 3 | `POST /api/wallet/recharge` with `{ "amountInr": -5000 }` | **`200 OK`** — wallet drained by `-₹5,000` (`api.ts:488`) | **P0** |
| 4 | `GET /api/public/share/:token` created with `hours: -1` (already expired) | **`200 OK`**, returns raw **`application/json`** instead of a map page (`api.ts:302`) | **P0** |
| 5 | `POST /api/webhooks/traccar/position` with **no secret header** | **`200 OK`** — fake coordinates injected into live vehicle (`api.ts:683`) | **P0** |
| 6 | GT06 Login `7878 0D 01 [IMEI] 0005 AABB 0D0A` (serial=`0005`, CRC=`AABB`) | Server ACK returned `78780501` **`AABB`** `91820D0A` — echoed **CRC instead of Serial!** (`tcpListener.ts:101`) | **P0** |
| 7 | Real TK103 location packet (`imei:...,tracker,...,A,2836.8340,N,...`) | **`tk103MovedVehicle: false`** — coordinates never parsed (`tcpListener.ts:191`) | **P0** |
| 8 | Teltonika IMEI handshake + Codec 8 AVL data frame | **`NO_AVL_ACK_SENT`** — missing mandatory 4-byte record count ACK (`tcpListener.ts:349`) | **P0** |
| 9 | Real AIS-140 `$PVT` packet at **`110 km/h`** (rule limit is `82 km/h`) | **`ais140AlertsDelta: 0`**, **`ais140PlaybackDelta: 0`** — bypassed alert & playback engines (`tcpListener.ts:194`) | **P0** |
| 10 | Real AIS-140 NMEA `DDMM.MMMM` packet (`2655.5300,N`) | **`lat: 2655.53°`** — off the planet (valid lat is `-90..+90`) (`tcpListener.ts:157`) | **P0** |

---

## 2. GPS ↔ VPS Tunnels: Current Reality vs What Production Needs

### How Data Actually Flows Today (With Every Broken Link Highlighted)

```mermaid
flowchart LR
    subgraph Hardware["GPS Trackers on Road (Airtel/Jio/Vi/BSNL SIM)"]
        G1["GT06 (:5023/5024)"]
        G2["AIS-140 (:5170)"]
        G3["Teltonika (:5027)"]
        G4["TK103 (:5001)"]
    end

    subgraph Network["Tunnel / Network Boundary"]
        NET["Home Wi-Fi / LAN 192.168.1.3\n(BLOCKED from 4G SIMs by CGNAT + Win Firewall!\nNo TLS/HTTPS on API, No Reverse Proxy)"]
    end

    subgraph ModeA["Path A: Local Node Direct TCP (Current Default)"]
        TCP["tcpListener.ts\n- No TCP stream framing/buffer\n- GT06 ACK serial bug\n- TK103/Teltonika unparsed\n- AIS-140 no DDMM/fix/H-vs-L"]
        APP_POS["applyParsedPosition()\nSKIPS: Alerts, Playback,\nOdometer, DB, Dual-IP Govt"]
    end

    subgraph ModeB["Path B: Docker + Traccar (infra/docker-compose.yml)"]
        TRC["Traccar Container\nBROKEN: default.xml removed in v6.2+\nBROKEN: ais140.port does not exist (must be its.port=5179)\nUNEXPOSED: Postgres:5432 & Redis:6379 open on 0.0.0.0!"]
        WH["POST /webhooks/traccar/*\nUnauthenticated when TRACCAR_ENABLED=false\nSKIPS: Alert Engine & Playback!"]
    end

    subgraph Storage["Storage (The Biggest Gap)"]
        RAM["In-Memory JS Object (state)\n100% LOST ON RESTART!"]
        PG["PostgreSQL + TimescaleDB + PostGIS\nNEVER QUERIED (only SELECT 1)!\nRLS enabled with ZERO policies = denies all!"]
    end

    subgraph Clients["Web & Android APK"]
        WEB["Next.js Web :3005"]
        APK["VandeTrack.apk\nHardcoded http://192.168.1.3:4000\nCleartext HTTP, Debug Key\nNo Push Notifications / Back Handler"]
    end

    G1 & G2 & G3 & G4 -. "Blocked unless Static Public IP VPS" .-> NET
    NET --> TCP --> APP_POS --> RAM
    NET --> TRC --> WH --> RAM
    PG -. "Disconnected" .-> RAM
    RAM -->|"REST + Socket.IO\n(Zero Auth!)"| WEB & APK
```

### Concrete Tunnel & Network Findings
1. **Why 4G SIM Trackers Cannot Reach Your PC Today:**
   - GPS trackers inside trucks/cars use cellular M2M SIMs (Airtel IoT, Jio, Vi, BSNL) and dial a **Public Static IPv4 + raw TCP Port**.
   - `192.168.1.3` is a private RFC-1918 LAN IP. Most Indian home/office broadband ISPs use **CGNAT** (no real public IPv4), Windows Defender Firewall is enabled on all 3 profiles (`Domain`, `Private`, `Public`) with zero VandeTrack rules applied yet, and port `5023` is already occupied on this PC by PID `9888` (`node server/index.js`).
   - **You cannot tunnel raw binary GPS TCP cleanly through standard HTTP tunnels (like Cloudflare Tunnel free tier) because GPS devices speak raw TCP, not HTTP.** You need either a **Cloud VPS with a Static Public IPv4** (AWS Mumbai `ap-south-1`, DigitalOcean Bangalore, E2E Networks — ~₹500–₹1,500/mo) or a **TCP port-forwarding tunnel** (`frp` / `rathole` / WireGuard from a cheap VPS to your home server, which adds latency and a single point of failure).
2. **`infra/traccar/traccar.xml` Production Blockers:**
   - **Line 9:** `<entry key="config.default">./conf/default.xml</entry>` — Traccar v6.2+ (`traccar/traccar:latest`) removed `default.xml`.
   - **Line 43:** `<entry key="ais140.port">5170</entry>` — **Wrong protocol key!** In Traccar, Indian AIS-140 is the **`its`** protocol (`<entry key="its.port">5179</entry>` or `5170`). Using `ais140.port` leaves port `5170` completely closed in Traccar!
   - **Line 19:** `<entry key="forward.json">true</entry>` — legacy key (modern Traccar prefers `<entry key="forward.type">json</entry>`).
   - **Lines 15 & 21:** Hardcoded `vandetrack_dev` DB password and `replace-with-webhook-secret` header instead of secrets injected at deploy time.
3. **`infra/docker-compose.yml` Exposure Risk:**
   - Exposes `5432:5432` (PostgreSQL), `6379:6379` (unauthenticated Redis!), `8082:8082` (Traccar admin), and `4000:4000` (unauthenticated HTTP API) directly to `0.0.0.0`. On a public VPS, **bots will compromise unauthenticated Redis and default-password Postgres within minutes!**
   - **Fix:** Remove `ports:` from `postgres` and `redis` (keep them internal to Docker network), place **Caddy or Nginx** in front for automatic HTTPS (`api.vandetrack.com`, `app.vandetrack.com`) + `wss://`, and expose ONLY `80`, `443`, and the specific GPS TCP ports (`5001`, `5023`, `5027`, `5170`/`5179`) in UFW/Security Groups.
4. **Outbound Command Tunnel (VPS → GPS Device) Is Broken:**
   - In direct TCP mode (`tcpListener.ts`), **no `Map<imei, net.Socket>` registry is kept** — so the server **cannot send GPRS commands (like Engine Cut / Immobilizer) back to a connected tracker!**
   - In Traccar mode (`traccar.ts:100–110`), `sendTraccarCommand()` omits the mandatory **`deviceId`** field from the POST body to `/api/commands/send`, guaranteeing `400/500` failure on real hardware!

---

## 3. Deep Protocol-by-Protocol Parsing Audit (`apps/api/src/services/tcpListener.ts`)

| Protocol | What Actually Works | Exact Bugs & Missing Spec Pieces |
|---|---|---|
| **ALL 4 Protocols** (`tcpListener.ts:308`) | Binds `0.0.0.0` sockets & logs hex/ASCII previews | **No TCP stream accumulator/framer!** Assumes 1 `data` chunk == 1 packet. Cellular networks split packets and batch black-box bursts -> **silent packet drops**. No `socket.setTimeout()` -> zombie socket leak. No unknown-IMEI onboarding queue. |
| **GT06 / Concox** (`:5023/:5024`, lines `95–138`) | Decodes `0x01` login, `0x12`/`0x22` lat/lng/speed/heading, CRC-ITU lookup table exists | **1.** `serialIdx = 2 + len - 1` (line 101) reads **CRC bytes instead of Serial bytes** (`2 + len - 3`) — **live-verified broken ACK!**<br>**2.** Incoming CRC is never verified.<br>**3.** `0x79 0x79` extended frames (modern 4G Concox VL03/JM-VL01) are rejected.<br>**4.** GPS valid-fix bit (`courseStatus & 0x1000`) & `0,0` coords aren't checked.<br>**5.** `0x16`/`0x26` Alarm packets (SOS, power cut, vibration) & `0x22` ACC/Ignition byte are ignored.<br>**6.** `imeiHex.replace(/^0+/, '')` strips multiple zeros instead of taking the 15-digit BCD slice.<br>**7.** `getListenerInfo()` hardcodes `5023` in SMS command even when `GT06_PORT=5024`. |
| **AIS-140 / NavIC** (`:5170`, lines `140–179`) | Extracts 15-digit IMEI, decimal degrees `Lat,N,Lng,E`, speed, SOS keyword match | **1.** **No `DDMM.MMMM` → decimal conversion** (`2655.5300,N` became `lat: 2655.53°`!).<br>**2.** No GPS fix (`1`/`A` vs `0`/`V`) or coordinate bounds (`-90..90`) check.<br>**3.** Hardcoded `parts[22]` for Ignition breaks across Indian VLTD vendors.<br>**4.** Doesn't distinguish `L` (Live) vs `H` (History) packets — old buffered packets overwrite live position with `new Date()` instead of GPS fix timestamp!<br>**5.** Ignores heading, satellites, battery voltage, main power cut, tamper alert, checksum `*CS`, and **never calls `forwardAis140DualIp()`**! |
| **TK103 / GPS103** (`:5001`, lines `181–192`) | Replies `LOAD` to `##` login and `ON` to 15-digit heartbeat | **Stubbed!** Never parses coordinates, speed, heading, or alarms from `tracker` frames (`line 191`). Vehicle never moves. |
| **Teltonika Codec 8/8E** (`:5027`, lines `341–351`) | Accepts 15-byte IMEI handshake with `0x01` | **Stubbed & protocol-violating!** Never decodes Codec 8/8E AVL binary records AND **never returns the required 4-byte integer record-count ACK**, causing real Teltonika devices to endlessly retry & disconnect. |

### Data Processing Pipeline Mismatch (Why Simulator Works While Real GPS Fails)

```mermaid
flowchart TD
    SIM["simulator.ts (Fake Trucks)"] -->|"Updates lat/lng/odo/todayKm"| PB1["Appends playbackHistory ✓"]
    PB1 --> ALT1["Runs evaluateAlertRulesForVehicle() ✓"]
    ALT1 --> WS1["Emits positions:batch + alert:new ✓"]

    REAL["tcpListener.ts / Traccar Webhook (REAL GPS)"] -->|"Updates ONLY lat/lng/speed/status"| MISS1["NO playbackHistory ✗"]
    MISS1 --> MISS2["NO Alert Rules Evaluated ✗"]
    MISS2 --> MISS3["NO Odometer / todayKm / Stops / Trips ✗"]
    MISS3 --> MISS4["NO DB Write ✗ (Lost on restart)"]
    MISS4 --> OVER["3 sec later: simulator.ts OVERWRITES real position if vehicle has routeKey! ✗"]
```

---

## 4. Endpoint-by-Endpoint Data & Presentation Audit

Every backend route in [api.ts](../apps/api/src/routes/api.ts) and how the frontend actually consumes and presents it:

| Endpoint | Auth / Validation | Persistence | How Data Is Presented in UI / APK | Real Bugs / Gaps Found |
|---|---|---|---|---|
| `GET /api/health` | None | N/A | Used by Account Server Connection test | Returns `db.connected: true` even in RAM-only mode (misleading if admin expects Postgres). |
| `POST /api/diagnostics/run` | None | N/A | **Account → Self-Diagnosis** | **BROKEN (`404`)!** `AccountAndDiagView.tsx:127` calls **`GET`** instead of **`POST`**. Always fails and claims server is offline! |
| `GET /api/bootstrap` | None | RAM only | Loads **entire system** in 1 giant JSON payload on startup | **Will not scale:** dumps all tenants, all vehicles, all playback histories (80 pts × N vehicles), alerts, invoices, certs in one unpaginated JSON. Zero tenant filtering! |
| `GET /api/search` | None | RAM only | **UNUSED!** | `CommandPalette.tsx` filters in-memory `bootstrap` arrays and never calls `/api/search`. |
| `GET /api/vehicles`, `POST /api/vehicles` | None, no `zod` | RAM only | `VehiclesView` list + `AddVehicleModal` | No duplicate IMEI/reg check. **No `PUT/PATCH` (Edit) or `DELETE` vehicle endpoint!** Registered vehicles vanish on restart. |
| `POST /api/vehicles/:id/ping` | None | RAM only | Map Refresh button & Live Drawer Refresh | **Fake!** Does not ping hardware; fabricates `lastUpdate = now` and random `180–420ms` latency, hiding truly dead devices. |
| `POST /api/vehicles/:id/immobilize` | **Fake OTP** (`len >= 4`), no auth | RAM only | `ImmobilizerModal` (`3×3` sheet & Live Drawer) | Speed `< 5 km/h` check works, **but** any 4 chars (`"aaaa"`) pass OTP; `sendTraccarCommand` misses `deviceId`; marks `immobilized=true` even if send fails! |
| `POST /api/vehicles/:id/safe-parking` | None | RAM only | Live Drawer & `3×3` sheet | Stores flag/schedule, **but NO server logic actually triggers an alarm** if a safe-parked vehicle moves! |
| `POST /api/vehicles/:id/share-link` & `GET /api/public/share/:token` | None, weak `Math.random` token | RAM only | `ShareLinkModal` → WhatsApp link | **2 P0 bugs:** (1) `expiresAt` is never enforced; (2) URL returns **raw JSON** instead of a live tracking map web page! |
| `GET /api/vehicles/:id/playback` | None | RAM only | **UNUSED!** | `LiveMap.tsx` reads `playbackVehicle.playbackHistory` from bootstrap instead; real TCP packets never append to it. |
| `POST/DELETE /api/geofences`, `/import-kml`, `POST /api/pois` | None | RAM only | `GeofencesView` + `LiveMap` overlays | Creating `POLYGON`/`RECTANGLE`/`CORRIDOR` submits `points: []` (no map drawing tool) → invisible & never matches! `POST /pois` has no delete/edit. |
| `PATCH /api/alerts/:id/ack`, `POST /api/alert-rules` | None | RAM only | `AlertsView` + Rule Builder | Only **3 of 30** alert types (`Overspeed`, `Temp`, `Fuel`) are evaluated, and **ONLY for simulator trucks**. No delete/toggle rule endpoint. No real Push/WhatsApp/SMS/Email delivery. |
| `GET /api/reports/:key` & `POST /api/scheduled-reports` | None | RAM only | `ReportsView` table, chart & CSV button | Date range picker doesn't exist/filter (`api.ts:435` ignores dates!). CSV vulnerable to Excel formula injection (`=CMD`). Scheduled reports have **no cron runner**. CSV download & `window.print()` **fail inside Android APK WebView**. |
| `POST /api/coins/transfer`, `POST /api/wallet/recharge`, `POST /api/invoices` | **Zero auth, zero Razorpay verify** | RAM only | `DealerHubView` + `AlertsView` wallet banner | Negative recharge drains wallet; self-transfer allowed; no real Razorpay order/webhook verification; wallet never debited on SMS/WhatsApp. |
| `PATCH /api/tenants/:id/theme` | None | RAM only | **UNUSED!** | `DealerHubView` white-label preview only changes CSS vars in RAM, never persists via this endpoint. |
| `POST/PATCH /api/jobsheets`, `POST /api/fitment-certs`, `POST /api/tickets`, `POST /api/announcements`, `POST /api/enquiries`, `POST /api/calls/initiate` | None | RAM only | `DealerHubView` & `AnnouncementModal` | Calling is a stub (no Exotel API call). No UI form for Enquiries or resolving Tickets. Fitment Cert has no photo upload (`FitmentImage 1–4`) or real PDF export on APK. |
| `GET /api/gps/listener-info`, `/raw-packets`, `POST /simulate-packet` | None | RAM only | `AccountAndDiagView` GPS Ports card | `lanAddresses[0]` picks VirtualBox **`192.168.56.1`** instead of Wi-Fi `192.168.1.3`! SMS command hardcodes `5023` instead of `config.gt06Port`. Raw packets don't live-update over WebSocket. |
| `POST /api/webhooks/traccar/position` & `/event` | **Bypassed when `TRACCAR_ENABLED=false`** | RAM only | Live Map via Socket.IO | Does not append `playbackHistory`, does not evaluate `alertRules`, does not update `odometerKm`/`todayKm`, does not validate `pos.valid` or `0,0`. |

---

## 5. UI / UX Flaws & Android APK Issues

### Web & Mobile UI/UX Flaws
1. **Dead / Placebo Controls (Destroys User Trust):**
   - `LiveDrawer.tsx:45–58`: Date pills (`Custom`, `Today`, `Yesterday`, `20 Dec`, `19 Dec`) highlight on click **but never change any KPI or route data** (and dates are hardcoded!).
   - `LiveMap.tsx:56,316`: **Cluster Overview** button toggles blue/white **but performs zero clustering**.
   - `AlertsView.tsx:63,369`: **Save Alert Preferences** flashes `"Alert Settings Saved!"` **without calling any API** — switching tabs wipes your choices!
   - `DealerHubView.tsx:464`: **White-Label Theme** resets on page reload.
2. **Stale WebSocket After Changing Server URL (`VandeTrackApp.tsx:111`):**
   - `connectSocket()` runs once on mount (`[showToast]`). Changing server URL in **More → App Server Connection** reloads REST data, **but keeps Socket.IO pointed at the old URL forever** until the app restarts!
3. **Map Marker DOM Churn (`LiveMap.tsx:197`):**
   - Calls `group.clearLayers()` and recreates all Leaflet HTML markers every 3 seconds on every `positions:batch` tick. At 100+ vehicles, this causes flicker, drops active tooltips, and heats up mobile phones. Should mutate existing `marker.setLatLng()` + rotate icon in-place.
4. **AudioContext Leak (`format.ts:66`):**
   - `playAlertBeep()` allocates `new AudioContext()` on every alert and **never calls `ctx.close()`**. After ~6 alerts, Chrome/Android WebView refuses new audio contexts and alert sounds silently die!
5. **Silent Failures in Offline Demo Mode:**
   - When the APK drops into Offline Demo Mode, clicking Add Vehicle, Safe Parking, Immobilize, Create Geofence, or Wallet Recharge still fires `apiFetch` to the dead server and throws unhandled rejected promises instead of warning or queuing cleanly.
6. **Stale `"44s ago"` Timestamps (`VehiclesView.tsx` & `LiveDrawer.tsx`):**
   - `formatAgo()` only recalculates when React re-renders (e.g., when a moving vehicle ticks). Parked/offline/static views never tick forward until an event triggers re-render.
7. **Accessibility:**
   - `layout.tsx:37` sets `maximumScale: 1` (blocks pinch-zoom accessibility).
   - Several inputs/selects across `AlertsView`, `GeofencesView`, `DealerHubView`, `Modals` still lack explicit `<label htmlFor>` / `id` / `name` pairings.

### Android APK-Specific Flaws (`VandeTrack.apk`)
1. **Hardware Back Button Exits App Immediately:** `@capacitor/app` is not installed/wired — pressing Android Back from Map View, Live Drawer, or a Modal kills/minimizes the app instead of navigating back.
2. **No Native Push Notifications (`@capacitor/push-notifications`):** Backgrounded/locked phones receive **zero SOS, theft, geofence, or overspeed alerts** (WebSocket dies when Android Doze sleeps the WebView).
3. **Broken CSV Export & PDF Print on Mobile:** `<a href=".../format=csv">` and `window.print()` fail or do nothing inside stock Capacitor Android WebView. Needs `@capacitor/filesystem` + `@capacitor/share` for native Android share/download.
4. **Security & Store Readiness:**
   - `usesCleartextTraffic="true"` + `androidScheme: 'http'` + debug keystore signing = **cannot ship to Google Play Store**, and traffic is unencrypted over public Wi-Fi / 4G until switched to HTTPS + release keystore + ProGuard/R8.
5. **Hardcoded LAN IP Default (`192.168.1.3:4000`):** Breaks as soon as router DHCP changes or the phone leaves Wi-Fi.

---

## 6. Critical Missing Features (Compared to Production GPS Platforms)

1. **Authentication, Multi-Tenant Isolation & RBAC Enforcement:** Login (Email/Phone + OTP/Password), JWT access + refresh tokens, PostgreSQL RLS `CREATE POLICY` rules bound to `app.current_tenant_id`, and actual middleware enforcing the `150+` authority codes.
2. **Real Database & Cache Persistence:** Wire `apps/api` repositories to PostgreSQL + TimescaleDB + PostGIS + Redis (live vehicle cache + reverse-geocoding grid cache).
3. **Real Public Share Tracking Webpage (`/share/[token]`):** Clean no-login mobile map page that respects `expiresAt` and updates live.
4. **Interactive Map Geofence Drawing Tool:** Leaflet-Geoman / MapLibre draw controls for real Polygon, Rectangle, Circle, and Road Corridor creation + bulk CSV/XLS upload.
5. **Real Reverse Geocoding + Trip/Stop/Odometer Engine:** Convert lat/lng to human street addresses (cached by ~100m grid cell to save 85%+ API cost) and derive Trips, Stops, Idle hours, and Driving Behavior automatically from incoming GPS streams.
6. **Real Alert Channels + Background Workers:** BullMQ + Redis workers for FCM Push (with custom Android siren channels), WhatsApp Business Cloud API, MSG91 DLT SMS, SMTP Email, and Scheduled Morning PDF Reports.
7. **Unknown IMEI Inbox + Device/SIM Inventory UI + Bulk Vehicle CSV Import:** So dealers can plug in a brand-new GPS box, see it appear in "Unregistered Devices", and assign it to a vehicle in 1 click.
8. **Real Hardware/India Integrations:** Complete Traccar sync (auto-create device in Traccar on vehicle registration, pass numeric `traccarDeviceId` to `/api/commands/send`), real Razorpay order + HMAC webhook signature verification, Exotel Click-to-Call API, and VAHAN/SARATHI hooks.

---

## 7. Prioritized Fix Roadmap (Exact Order to Make This Production-Ready)

### Tier 1 — Immediate Bug Fixes (Can Be Fixed Today in 1–2 Hours)
- Fix `AccountAndDiagView.tsx:127` (`method: 'POST'` on `/api/diagnostics/run`) + prefer non-VirtualBox Wi-Fi LAN IP + wire `socket.on('gps:raw_packet')` + reconnect Socket.IO when server URL changes.
- Fix `tcpListener.ts`: add TCP frame buffer, fix GT06 `serialIdx = 2 + len - 3` + CRC check + `0x7979` + valid-fix check, fix AIS-140 `DDMM.MMMM` conversion + `H`-vs-`L` + dual-IP forward, parse TK103 coordinates, add Teltonika Codec 8 parser + 4-byte ACK, and route `applyParsedPosition` through **alert rules + playback + odometer** (and pause simulator overwrite on any vehicle that receives a real GPS packet!).
- Fix `api.ts`: enforce share-link `expiresAt` + add a real `/share` map view, validate positive amounts with `zod`, prevent duplicate IMEIs, require webhook secret always, pass `deviceId` in `sendTraccarCommand`, and fix `traccar.xml` (`its.port`, remove `default.xml`, use `forward.type=json`).
- Fix frontend quick wins: reuse singleton `AudioContext`, update Leaflet markers in-place (`setLatLng`), persist Alert Settings & White-Label Theme via API, remove dead placebo states (or wire them), and add `@capacitor/app` Android back-button handling.

### Tier 2 — Core Production Foundation (Before Onboarding Real Customers)
- Wire **PostgreSQL + TimescaleDB + PostGIS** persistence + add RLS `CREATE POLICY` statements.
- Add **Auth (JWT + OTP)** + real **Multi-Tenant RBAC middleware** + real 2FA OTP for Immobilizer.
- Deploy to a **Cloud VPS (AWS Mumbai / DigitalOcean Bangalore / E2E)** with **Static Public IPv4**, **Caddy HTTPS (`api.vandetrack.com`, `app.vandetrack.com`)**, internal-only Postgres/Redis, and **Traccar** as the 200+ protocol ingestion engine.

### Tier 3 — Mobile & Commercial Launch
- Integrate **FCM Push Notifications** (`@capacitor/push-notifications`), native CSV/PDF Share (`@capacitor/filesystem` + `@capacitor/share`), real **Razorpay** webhooks, **WhatsApp/MSG91**, interactive map geofence drawing, and sign a **Release AAB/APK** over HTTPS.

