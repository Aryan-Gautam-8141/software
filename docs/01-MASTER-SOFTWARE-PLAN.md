# GPS Tracking & Fleet Management Software — Master Plan (v2.0: Live Logged-In Portal Verified)

> [!IMPORTANT]
> **Live Logged-In Chrome Scan — Complete! (100% Read-Only & Privacy-Safe)**
> Aapke Chrome me logged-in **chaaron portals** ko directly scan kiya gaya:
> 1. **Millitrack:** `https://track.millitrack.com/modern/#/`
> 2. **Uffizio / Trakzee:** `https://trakzee.uffizio.com/jsp/index.html` *(v04.215.25)*
> 3. **TrackoBit:** `https://tbtrack.trackobit.com/gps/web/...`
> 4. **Fleettrack / Track In Web:** `https://web.fleettrack.co.in/` *(Flutter Web)*
>
> **Safety & Privacy Verified:** Koi edit, save, delete, command, immobilize, SMS/WhatsApp ya payment trigger nahi hua. Kisi bhi real plate number, IMEI, customer name, phone, email ya token ko record nahi kiya gaya (`web.whatsapp.com` tab privacy ke liye deliberately skip kiya gaya).
> *(Small note: Uffizio me andar `Travel Summary` report open karne par backend session expire hokar `trakzee_login.jsp` par redirect hua, isliye bina re-login kiye hum back aa gaye — lekin uske poore 24 report categories, 6 chart categories aur 8 settings categories 100% capture ho gaye! Geofence/POI create fields TrackoBit aur Fleettrack se verify ho gaye.)*

---

## 1. Chaaron Logged-In Portals Ka Exact Scan & Analysis

### Master Comparison Snapshot

| Platform | Tech / Aesthetic | Best Strength (Jo Hum Direct Adopt Karenge) | Weakness / Gap (Jo Hum Better Banayenge) |
|---|---|---|---|
| **Millitrack** | React + Material-UI, `#361DDB` Indigo rail, `#FAFAFA` bg, `Roboto` | **Clean 60/40 Live Map + Donut Chart**, 4 vertical quick FABs, Playback bottom widget (`1x–5x`), crisp `Create Device` form, **18 Event Types**, `CAN` raw telemetry view | Web me dedicated SMS/WhatsApp/Push/Sound channel matrix missing; `Share` button ka `aria-label` galat (`"copy"`) tha |
| **Uffizio / Trakzee** | White-label iframe, mustard-gold rail, `Open-Sans` | **Enterprise Beast:** **24 Report Categories (~130+ reports!)**, **6 Chart Categories**, **AI Zio** assistant, **EV/BMS**, **Tire/TPMS**, **Elock**, **AdBlue**, **Eye Sensor**, **DVIR**, **Cloud Download**, global **Search Screens** | Legacy iframe UX dense hai — hum iska *feature power* lenge par *UX* Fleettrack jaisa clean rakhenge |
| **TrackoBit** | Server-rendered, `#442063` plum sidebar, `Roboto`, **6 languages** (EN, HI, TA, AR, FR, ES) | **B2B Reseller/Dealer King:** Multi-tier `Transporter` hierarchy, **Coin Banking**, **GST Invoices + Razorpay**, **Technician JobSheets**, **AIS-140 Fitment Certificate**, **150+ RBAC `*_AUTHORITY` flags**, **27 Alerts + 11 template tokens**, **KML Geofence**, **VAHAN/SARATHI**, **Announcements**, **Tickets** | Old-school table UI heavy lagta hai; SMS/WhatsApp credit UX & live map visual polish Fleettrack se peeche hai |
| **Fleettrack (`Track In Web`)** | Flutter Web CanvasKit, **56px top bar**, `#C62828` Red + `#212121` Charcoal + `#1976D2` Blue, `Nunito` + `Roboto` | **Best-in-Class UI/UX:** No bloated sidebar (**8 clean horizontal tabs**), **3×3 overflow quick sheet**, **23-tile Live KPI Grid**, **geofence-relative addresses** (`6.2 kms from GeoFence`), **Alerts \| AI Alerts**, **inline wallet banner** on Alert Settings, **direct WhatsApp/Call/Email Support**, instant freshness badge (`44s ago`) | CanvasKit web app hone se text select/SEO/bundle heavier ho sakta hai; `Self-Diagnosis` web tabs me nahi dikha (likely mobile-only!) |

---

### 1A. Millitrack (`track.millitrack.com/modern/#/`) — Live Tracking & Alerts

- **Visual & Layout:** Collapsed/expandable left `#361DDB` indigo icon rail | **60% Google Map** | **40% White Panel** (collapsible Org Header + Status Donut Chart + Search + `FILTER` / `ALL` + scrollable Vehicle Cards).
- **Status Buckets (Donut + Filter):** `Running`, `Idle`, `Stopped`, `Inactive`, `No Data`, `Expired`, `Exp. Soon`, `Total`.
- **Map Toolbar:** `Map` / `Satellite` (`Terrain` + `Labels` popover), Fullscreen, Traffic, Layers, Geofence/POI toggle, **Red Refresh**, Recenter/Fit bounds, Street View Pegman.
- **Vehicle Card & 4 Vertical Circular Indigo FABs:**
  - Data: Illustration icon, live speed (`km/h`), vehicle ID, distance pill (`km`), last address, `Today Running / Stopped / Idle` timers, last update timestamp.
  - 4 Quick FABs: **`Play`** (Playback) | **`Share`** (Live Link) | **`Lock`** (Immobilize) | **`P`** (Safe Parking).
- **Bottom Playback Overlay:** Collapsible `Configure` bar (Device, Period, `SHOW`), timeline scrubber (`0..N`), Play/Pause pill, **Speed Slider (`1–5`)**, chips (`Vehicle`, `Distance km`, `From/To`), green directional polyline + numbered orange teardrop stop pins + floating `X` reset.
- **All 18 Verified Event / Alert Types (`#/reports/event`):**
  1. `Status online` · 2. `Status unknown` · 3. `Status offline` · 4. `Device inactive` · 5. `Device moving` · 6. `Device stopped` · 7. `Speed limit exceeded` · 8. `Fuel drop` · 9. `Command result` · 10. `Command Send` · 11. `Geofence entered` · 12. `Geofence exited` · 13. `Alarm` · 14. `Ignition on` · 15. `Ignition off` · 16. `Maintenance required` · 17. `Text message received` · 18. `Driver changed`.
  - Filters: Device, Group, Date presets (`Today`, `Yesterday`, `This/Previous Week`, `This/Previous Month`, `Custom`), Event Type. Exports: `PDF`, `XLS` (`50 rows/page`).
- **16 Verified Reports:** Summary, Events, Ignition Hours, AC Hours, Stops, Trips, Route, Offline Duration, Chart, Geofences, **Devices Documents** (RC/Exp tracking), **More Details / CAN Data** (`Fix Time`, `Server Time`, `Ignition`, `AC`, `blocked`, `CAN Captured Time`), Point Transactions, Transactions Invoice, User & Device Report, Device Report Only.
- **Exact `Create Device` Form (12 Fields):** `Vehicle Number*`, `IMEI Number*`, `Device SIM Number*`, `Device Model`, `Group`, `Driver Name`, `Driver Contact Number`, `Category`, `Attributes`, `Device Remarks`, `SIM APN`, `SIM Provider`.
- **Exact `Create User` Preferences:** `Email`, `Map Layer`, `Coordinates Format`, `POI Layer`, `Default Lat/Lng/Zoom`, `User Limit*`, `Device Limit*`, `Speed/Distance/Volume Units`, `Timezone`, `12-Hour Format`, `Disabled`, `Readonly`, `Device-Readonly`, `Limit-Commands`, `Attributes`.

---

### 1B. Uffizio / Trakzee (`trakzee.uffizio.com`, v04.215.25) — Reports, Geofences & Enterprise Depth

- **Top Shell Gems:** **`AI Zio`** assistant, **Dashboard** (+ **BMS** EV view), **Tracking**, **Reports**, **Charts**, **Settings**, **Streaming**, **Cloud Download**, **Announcement/Chat**, **Global `Search Screens` Magnifier** (must-have for big apps!), **Notifications Bell**.
- **ALL 24 Verified Report Categories (130+ Reports!):**
  - *Core (Phase 1 Priority):* **Activity (17)** (Today Activity, Travel, Travel History, Trip, Stoppage, Idle, Inactive, Live Matrix, Speed vs Distance, Status Summary, Object Status, Daywise Distance, Overspeed Summary, Daywise Work Hour, Trip Wise Event, Daywise Duration, Travel Data Summary) · **Geofence-Address (10)** (Geofence, Address, Fence Inside/Outside Travel, Geofence-to-Geofence Trip, Base Location Trip, Geofence Trip, Address Wise, Trip Dashboard, In/Out Summary) · **Alert (5)** (Object Alert, Driver Alert, Alert Status, Alert Summary, Distance vs Alerts) · **Sensor (8)** (Ignition, AC, AC Misused, Analog, RFID, Digital Ports, Immobilize, Sensor Data) · **Reminder (2)**.
  - *Business & Fleet (Phase 2 Priority):* **Fuel (6)** (Fill-Drain, Economy, Consumption, Trip Summary, Trip Cost, Dashboard) · **Expense (6)** (Object Cost, Maintenance History, Category Wise, Monthly Cost, Approved vs Actual) · **Driver Activity (7)** + **Driver Behaviour (6)** (`RAG Score`, `Perfection Score`, `Analytics Prediction`, `Seatbelt Compliance`) · **Trip Classification (2)** · **Billing (6)** (`Postpaid History`, `Expiry Log`, `Admin Wise Object`, `Payment Summary`) · **Logs (6)** (`User Access`, `Email Status`, `System/Device Log`, `Announcement Summary`) · **Hardware Maintenance (2)** · **Toll (2)** (`Toll Travel Distance`, `Toll Summary`).
  - *Specialized Add-Ons (Phase 3 Priority):* **Temperature (8)** (Cold-chain!) · **Job (9)** · **AdBlue (2)** · **RPM (2)** · **Elock (5)** (Keypad Access, Violation, Lock/Unlock) · **Tire/TPMS (10)** (Pressure, Tread Depth, Predicted Distance, Unsafe Utilization) · **OBD (7)** (`Health Status`, `Engine Temp`, `Voltage`, `Doors`, `CAN`) · **Eye Sensor (3)** · **Video Telematics (6)** (`Warning`, `Media Gallery`, `ADAS/DMS`, `Driver Fatigue`) · **DVIR (1)** · **EV / BMS (7)** (`BMS Status`, `EV Parameter`, `Battery Temp/Fault`, `Charging Pattern`, `Charge-Discharge History`).
- **6 Verified Chart Categories:** Activity (`Distance`, `Duration`, `Speed Vs Time`, `Battery Voltage`, `Work Hour`, **`Heat Map`**), Alert, Fuel (`Fill-Drain`, `Economy`), Expense (`Cost Distribution`, `Cost By Time`), Temperature, **BMS** (`SOC vs Time`, `Temp vs Time`, `Consumption vs Distance`, `Voltage vs Current`).
- **8 Verified Settings Categories:** General (`Reseller`, `Company`, `Sub Users`, `Branch`, `Beacon`, `Alert Template`, `DVIR`, `Driver Rating`), Master (`Reminder Rule`, `Announcement`, `Cloud Download`, `Classify Trips`, **`Schedule Command`**, `Fuel Price`), **Address & Geofence** (`Address/POI`, `Geofence`, `Geofence Group`), Job (`Route Optimization`, `Form`), Elock (`Authorize Geofence`, `Sublock`), Technician (`Task`, `Leave`), Billing (`Tariff Plan`), **Bulk Object Update**.

---

### 1C. TrackoBit (`tbtrack.trackobit.com/gps/web/...`) — Reseller, Dealer, Billing, Support & RBAC King

- **Exact Navigation:** `Home` (Dashboard, Advance, Analytics) | `Manage` (Vehicles, Devices, **Transporter**, **Manage Technician + JobSheet**, User Groups, Driver, Geofence, Payment Detail, **Enquiry**, Device Inventory) | `Reports` (**23**, incl. **`Coin Banking`**, **`Google Map Api Record`**, **`Sim Tracking Report`**, **`Send Command Logs`**, **`Subscription Changed/Expired`**) | `Alerts` (**Add Alerts**, Notification List, Service & Maintenance, **Parked Schedular**, **Announcement**) | `Manage Tour` | `More` (**State Fuel Price**, **Check License — Parivahan**, **Check RC — Vahan**) | `Settings` (Theme Setting, Vehicle Config, **Certificate**, **Custom Fields**) | `Support` (**Raise Ticket**, **Answer Tickets**) | `Access Management` (**Role & Authority Matrix**).
- **Multi-Language Ready:** `English`, **`Hindi`**, **`Tamil`**, `Arabic`, `French`, `Spanish`.
- **Table Power UX:** Pill status counters (`ALL`, `RUNNING`, `STOPPED`, `OVERSPEED`, `IDLE`, `UNREACHABLE`, `NEW`, `INACTIVE`), Quick Chart toggles (`Added`, `Subscription Start/Due`, `Inactive`, `Device Type`), `No of Rows`, `Column Visibility`, `+ Add`, Global Export Modal (`PDF` / `Excel` / `Send via Email Template`).
- **Reseller / Dealer (`Transporter`) Scaling Controls:**
  - `Subscription Start / Due / Extend Date` + `Overwrite Subscription for all vehicles` + `Expiry Count`
  - `Data Restriction (in Days)` (older history lock!)
  - `Max Radius For Nearest POI` + `Min Distance For Address` (saves Geocoding API bills!)
  - `GSTIN`, `Website`, `Custom Domain*`, `Theme Colors`, `Custom Fields` dynamic schema builder (`Vehicle` / `Trip`), per-transporter `Distance Variation` & `Lock Button` toggle!
- **Coin Wallet, Billing & Razorpay:**
  - **`Coin Banking`:** Transfer credits (`No. of Coins*`) down the hierarchy + full audit report.
  - **`Payment Detail`:** Assign to `Vehicle` or `Transporter`; `Selling Price`, `Term` (`Monthly` / `Quarterly` / `Half Yearly` / `Yearly`), `Installation Date`, `Rental Due Date`.
  - **Create Invoice:** `Amount*`, `Tax*` (GST), `Total Amount`, **Razorpay** integration!
  - **Payment Received:** `Set Off Amount`, `Payment Mode*`, `Technician` (cash collection tracking!).
- **CRM, Calling/Support, Technician & Announcements:**
  - **`Enquiry` module** (Lead tracking!) + **`Raise / Answer Tickets`** (6 categories: `Vehicle Offline`, `Account Related`, `Software Demo`, `Video Demo Request`, `Explain Software Feature`, `Software Error`).
  - **`Announcement` Pop-up:** Target `TRANSPORTER`, validity (`HOURS`/`DAYS`), `TEXT`/`IMAGE`, Preview, `"Don't show again"`, `"Request For Profile Update"`.
  - **`Technician JobSheet` (7 Job Types!):** `New Installation`, `Sim Change`, `Device Change`, `Wire`, `Payment Collection`, `Upload Documents`, `Other Jobs` (`ALL / PENDING / COMPLETED` + `"Allow access to all vehicle list"`).
- **AIS-140 / VTD Fitment Certificate Generator:** `Dealer Copy` / `Customer Copy` / `Department Copy`, `FitmentImage 1–4`, `Vendor Logo 1–2`, `PAN`/`Aadhaar`, `SOS count`, `Chassis / Engine / RTO / ICCID / Due Date`! *(Bahut bada Indian market differentiator!)*
- **Device & SIM Inventory:** Track `SIM` + `DEVICE` (`Primary` + `Secondary SIM` + multi-operator APN presets: Airtel IoT, Jio, Vi, BSNL), wiring flags (`Ignition wire (+)`, `AC wire (+)`, `Analog Sensor`), protocol ports, bulk upload, assign to `Client` / `Technician`.
- **150+ Granular `*_AUTHORITY` RBAC Matrix (Grouped):**
  - *Channels:* `SMS`, `EMAIL`, `TELEGRAM`, `WHATSAPP`, `WEB_NOTIFICATIONS`, `MOBILE_OTP`
  - *Security:* `VEHICLE_LOCK`, `LOCK_PASSWORD`, `UNLOCK_IN_GEOFENCE (+OTP)`, `CREATE_TRIP_WITH_OTP`, `PARKED_SCHEDULAR`, `SOFT_DELETE`, `RESTRICT_VEHICLE_EDIT`
  - *Telematics:* `FUEL_*`, `LOAD_*`, `TEMP_*`, `E_LOCK`, `DMS/ADAS`, `VIDEO_DEVICE`, `CLOUD_BACKUP_EVIDENCE`, `PANIC_BUZZER`, `BATTERY_DISCONNECT_HOOTER`, `BRAG_REPORT`, `MACHINE_WORKING`
  - *APIs & Admin:* `VAHAN_API`, `SARATHI_API`, `GOOGLE_MAP`, `PUSH_API_LOGS`, `CUSTOM_SMS_API`, `KML_UPLOAD`, `VAULT_ACCESS`, `SUPPORT_BILLING`, `CHANGE_OWNER`, `UPDATE_EXPIRY`, `CLIENT_THEME_CHANGE`, `SCHEDULED_REPORT_NEW`
  - *Hide/No-Access Toggles:* `DASHBOARD_NO_ACCESS`, `REPORTS_NO_ACCESS`, `HIDE_CLIENT/VEHICLE/DEVICE/TRANSPORTER_VIEW`.
- **27 Verified Alert Types + Smart Rule Builder:** `Trip Created/Started/Completed`, `Geofence In/Out`, `Geofence Exit Without Trip`, `Unauthorized Stop`, `Abnormal Stoppage`, `Idle`, `Parked`, `Overspeed`, `Route Deviation`, `Ignition On/Off`, `AC Change`, `Seat Belt`, `Panic On`, `Battery Disconnect`, `Device Detached`, `Towing Alert`, `Jamming Alert`, `GNSS Jamming Alert`, `Unreachable`, `Under/Over Drive Daily & Weekly Distance`.
  - Sensor operators: `=`, `>`, `<`, `>=`, `<=`, `Range`; Filters: `INSIDE/NOT IN Geofence`, `ON/NOT ON Trip`.
  - **11 Dynamic Message Template Tokens:** `+ Vehicle Number`, `+ Vehicle Alias`, `+ IMEI`, `+ Lat`, `+ Lng`, `+ Address`, `+ Speed`, `+ Time`, `+ Status`, `+ Sensor Value`, `+ Vehicle Type`.
- **Geofence Create Details:** Assign (`All` / `Vehicle` / `Transporter` / `Group`), `Geofence Code`, `Transit Time (1–30 days)`, `Customer`, `Category`, `Select Tour`, **`Upload KML File`**.

---

### 1D. Fleettrack / Track In Web (`web.fleettrack.co.in`) — Pixel-Verified UI/UX Design System

#### Exact Color Palette (Design Tokens — Sampled Live!)

| Token | Hex | Kahan Use Hota Hai |
|---|---|---|
| **Brand Accent (Default)** | `#C62828` | Logo, active tab icon/underline, sub-headers, active date pill, `REC` dot, Alert icons, Support CTAs *(White-label me dealer apna color replace karega!)* |
| **Dark Charcoal CTA** | `#212121` | `+ Add GeoFence` pill FAB, sticky `✓ Save` bar, high-contrast freshness pill (`44s ago`) |
| **KPI & Link Blue** | `#1976D2` | Saari KPI tile values, geofence km, clickable addresses, alert timestamps, map clusters |
| **Canvas / Topbar / Cards** | `#FFFFFF` | 56px top bar, floating KPI tiles, cards |
| **Soft Surface / Pill Input** | `#FAFAFA` | Search capsules, drawer background |
| **Row Hover / Divider** | `#F4F4F4` / `#EBECEC` | Clean horizontal dividers (no heavy wireframe boxes!) |
| **Status: Moving** | `#2E7D32` | Speed value & moving badge |
| **Status: IGN ON** | `#4CAF50` | Ignition ON pill |
| **Status: Idle** | `#FF7043` | Idle orange badge |
| **Status: IGN OFF** | `#FF9800` | Ignition OFF indicator |
| **Status: NoData** | `#C62828` | Offline / No data alert |

#### Typography & Icons
- **Primary Font:** **`Nunito`** (Regular + Bold — friendly, rounded geometric, numbers bahut readable!)
- **Fallback / Data Font:** `Roboto`
- **Icons:** Material + Cupertino + Font Awesome 7 + clean custom Filter/Sort icons.

#### Navigation & Screen Architecture (Zero Clutter!)
- **Top Bar (ONLY `56px` height, `#FFFFFF`, subtle shadow — NO bulky left sidebar!):**
  - Left: Brand Logo
  - Center/Left Tabs (8 single-line items, active `2px` underline): **`Vehicles`** · **`Map View`** · **`Report`** · **`Alerts`** · **`Driver`** · **`GeoFences`** · **`Tolls`** · **`Account`**
- **Verified Split Proportions (`1366px` viewport):** `500px` Left Panel (~37%) | `866px` Right Panel (~63%).
- **9 Signature UX Patterns (Jo Hum Copy + Upgrade Karenge!):**
  1. **Vehicles List:** 2 centered elevated `#FAFAFA` pills (`Search` + `All Vehicles`) → centered underline counters (`All`, `Moving`, `Idle`, `Parked`, `NoData`, `Expired`, `Disabled`) → single-line rows with **3D isometric vehicle icon**, `REC` badge, **geofence-relative address** (*"6.2 kms from GeoFence: Depot"*), freshness (`41s ago`), `IGN ON/OFF`, `Today: XX Km`, and `...` button.
  2. **`...` 3×3 Centered Quick-Action Modal Sheet** (1-click access!):
     `Safe Parking` | `Immobilizer` | `Live Share`
     `Expenses` | `Fuel` | `Reminder`
     `Edit` | `Playback` | `Create GeoFence`
  3. **Live Vehicle Drawer (`500/866` split):** Colored header (`← Live`), top summary card (`REC`, clickable blue address, `ODO` black chip, daily km, **`44s ago`** charcoal pill), **Horizontal Date Pill Strip** (`Custom`, `22 Dec`, `21 Dec`, ...), and **23-Tile Floating White KPI Grid (4×6):**
     - *Movement:* `Playback (km)`, `Avg Speed`, `Max Speed`, `Overspeed KM`, `Moving Time`, `Parked`, `Idling`, `No. of Stops`
     - *Hardware:* `Built-in Battery`, `Primary Eng.`, `Secondary Eng.`, `A/C`, `External Voltage`, `Sat. Status`
     - *Fuel & Sensors:* `Fuel Cons.`, `Fuel Fill`, `Fuel Theft`, `Mileage`, `Fuel Mileage Report`, `Temp Graph`, `Humidity Graph`
     - *Quick Actions:* `GeoFence Events`, **`Call Driver`**!
  4. **Map View:** Full-bleed map, left floating vertical icon stack (`Layers`, `Info`, `Traffic`, **`Cluster toggle`**, `Directions`, `Refresh`, `Street View`), bottom-right `Recenter` + `+/-`, color-coded teardrop pins with top-down 3D vehicles & blue numeric cluster circles.
  5. **Report Screen:** Left pane `Special Reports` accordion cards with tinted squircle icons (`Dashcam`, `Events & Behavior`, `Fuel & Sensor`, `Geofence`, `Job Code`, `Travel & Trip`, `Other`). Right pane: `From → To` pill + circular `>` button + `Yesterday` / `Last 7 days` chips + `Overview | Documents` + **3×3 KPI Tile Grid**.
  6. **Alerts Screen:** Two clean tabs — **`Alerts` | `AI Alerts`** (robot icon!) — centered rounded cards (`480px` max) with **2-letter colored circular avatar badges** (`Ex`, `Lo`, `Pl`), concise title, 1-line subtitle, blue timestamp, Quick Refresh + Gear icon!
  7. **GeoFences Screen:** Matching 2-letter colored circular badges + km radius + prominent bottom-right `#212121` pill FAB **`+ Add GeoFence`**.
  8. **Alert Settings Screen:** Brilliant **inline soft-orange wallet banner** (*"SMS & WhatsApp alerts use your wallet balance. Tap here to recharge."*) + Accordions (`Basic Alerts`, `Vehicle Alerts`) + sticky bottom `#212121` **`✓ Save`** bar.
  9. **Customer Support Screen:** Clean 3-row direct action card: **WhatsApp** · **Call** · **Email**.

> [!NOTE]
> Fleettrack ke web portal me `Self-Diagnosis` label nahi mila (wo mobile app me hota hai). **Hum apna Self-Diagnosis Tool Web + Mobile DONO me daalenge** — ek killer support-saving upgrade!

---

## 2. Hamare "Best-of-All-4" Software Ka Winning Blueprint

Hum **charo portals ke flaws chhodkar sirf unke #1 features** ko ek single, fast, clutter-free product me mila rahe hain:

| Layer | Kiska Inspiration? | Plus Hamara Unique Upgrade |
|---|---|---|
| **UI / UX & Colors** | **Fleettrack** (`56px` top bar, `Nunito`, 3×3 quick modal, 23-tile live drawer, 2-letter badges, `Alerts \| AI Alerts`, inline wallet banner) | **Dark Mode toggle** + **White-label CSS theme tokens** (`--brand-primary` etc.) + **Business vs Personal** simplified mode + **Global `Ctrl+K` Screen Search** (Uffizio inspired!) |
| **Live Map & Playback** | **Millitrack** (Donut summary option, 4 FABs, `1x–5x` Playback bottom bar, CAN telemetry) + **Fleettrack** (Cluster toggle, Quick Refresh, `44s ago` badge, geofence-relative address) | **Safe Immobilizer** (speed `< 5 km/h` + OTP/PIN + audit log) + **Temporary Share Live Link** (expiry timer) |
| **Alerts & Rules** | **TrackoBit** (27 alert types + sensor operator rules + **11 template tokens**) + **Millitrack** (18 events + Doc Expiry) + **Fleettrack** (`AI Alerts` + wallet banner) | **Per-Channel Matrix** (In-App Sound Siren / Push / WhatsApp / SMS / Email / Telegram) + **Cooldown anti-spam** |
| **Geofences, POI & Reports** | **Uffizio** (24 categories, 6 charts, Heat Map, EV/BMS, Tire, Elock, Cold-chain) + **TrackoBit** (KML upload, Transit Time `1–30 days`, PDF/Excel/Email modal) | **Scheduled Morning Digest** (Email + WhatsApp PDF) + **POI/Geofence Tolerance slider** (`100m` default) |
| **Reseller, Dealer, Billing & Calling** | **TrackoBit** (Multi-tier `Transporter`, **Coin Banking**, **Razorpay GST Invoice**, **Technician JobSheet**, **AIS-140 Fitment Cert**, **150+ RBAC flags**, **Announcements**, **Enquiry & Tickets**, **Custom Fields**, **VAHAN/SARATHI**) | **Click-to-Call CRM Desk** (Exotel/Knowlarity + call recording + follow-up timer) + **Auto-generated Branded Flutter Apps** + **EN / HI / TA** multi-language Day-1 ready! |
| **Diagnostics & Support** | **Fleettrack** (WhatsApp/Call/Email Support + Mobile Self-Diagnosis) | **Web + Mobile Self-Diagnosis** (*"Packet ping received in 3s, DND check OK!"*) + **Send Command ACK Logs** |

---

## 3. Diagrams (System, Flows, Hierarchy, DB & Verified Wireframe)

### Diagram 1: Complete System Architecture

```mermaid
flowchart TD
    subgraph Field["1. Field / Vehicles"]
        D1["GT06 / Concox / Wetrack"]
        D2["Teltonika (Codec 8 / 8E / OBD)"]
        D3["AIS-140 / NavIC VLTD"]
        D4["Sensors (Fuel, Temp, Elock, TPMS, BMS, Dashcam)"]
    end

    subgraph Ingest["2. Ingestion Layer"]
        GW["Multi-Protocol Gateway (Traccar Engine / Go TCP)"]
        GOV["State Govt / NIC Server (AIS-140 Dual-IP)"]
    end

    subgraph Process["3. Real-Time Brain"]
        Q["Queue (Redis Streams / BullMQ)"]
        ENG["Event & Rule Engine (27+ Alerts, 11 Tokens, Cooldown)"]
        GEO["Geocoder Cache (Grid + Geofence-Relative Address)"]
    end

    subgraph Storage["4. Data Layer"]
        REDIS["Redis (Live RAM State + Freshness)"]
        TSDB["PostgreSQL + TimescaleDB (History, CAN, BMS, Trips)"]
        PGIS["PostGIS (Polygon, Corridor, KML, POI Radius)"]
        S3["S3 / R2 Storage (Docs, Fitment Photos, Clips, PDFs)"]
    end

    subgraph API["5. Platform Backend (NestJS Multi-Tenant)"]
        REST["REST API + 150+ RBAC Guard + RLS"]
        WS["WebSocket Gateway (Live Map + Sound Alerts)"]
        JOBS["Workers (Scheduled Reports, Expiry, Coin/GST Bills)"]
        EXT["India APIs (Razorpay, VAHAN, SARATHI, FASTag)"]
    end

    subgraph Channels["6. Alert & Calling Desk"]
        FCM["Push + Sound (FCM)"]
        WA["WhatsApp / DLT SMS / Telegram"]
        MAIL["Email (PDF / Excel Digests)"]
        CALL["Click-to-Call / IVR (Exotel / Knowlarity)"]
    end

    subgraph Clients["7. Clean White-Label Clients"]
        WEB["Web App (56px Topbar, EN/HI/TA, Theme Tokens)"]
        APP["Flutter App (Android / iOS + Self-Diagnosis)"]
        TECH["Technician App (JobSheets + Fitment Cert)"]
        LINK["Public Share Live Link"]
    end

    D1 & D2 & D4 --> GW
    D3 --> GW
    D3 -.->|"Dual-IP Copy"| GOV
    GW --> Q
    Q --> ENG
    ENG <--> GEO
    ENG --> REDIS & TSDB
    ENG <--> PGIS
    ENG --> WS
    ENG --> FCM & WA & MAIL
    REST <--> REDIS & TSDB & PGIS & S3
    REST <--> EXT & CALL
    JOBS <--> TSDB & S3
    JOBS --> WA & MAIL
    WS --> WEB & APP & LINK
    REST --> WEB & APP & TECH & LINK
```

---

### Diagram 2: Live GPS Packet → Moving Vehicle + Alert (Target `< 2 sec`)

```mermaid
sequenceDiagram
    participant GPS as Vehicle GPS / Sensor
    participant GW as TCP Gateway
    participant ENG as Rule & Geo Engine
    participant DB as Redis + TimescaleDB + PostGIS
    participant WS as WebSocket Server
    participant UI as Web / Flutter App
    participant CH as Push / WhatsApp / SMS / Sound

    GPS->>GW: Packet (IMEI, Lat/Lng, Speed=95, Ign=ON, Fuel/Temp)
    GW->>GW: Parse Protocol & Check Drift
    GW->>ENG: Normalized Telemetry Event
    ENG->>DB: Update RAM Live State + Store History
    ENG->>DB: Evaluate Rules (Speed>80, Geofence, Sensor Range)
    DB-->>ENG: Rule Matched + Check Cooldown + Check Wallet Balance
    ENG->>WS: Push Live Update + Alert Card + Template Tokens
    WS-->>UI: Smooth Move + "1s ago" Pill + Siren Sound!
    ENG->>CH: Render "{Vehicle}: 95 km/h near {Geofence}"
    CH-->>UI: Push + WhatsApp + Log Delivery Status
```

---

### Diagram 3: Multi-Tier Reseller, Dealer, Coin Wallet & Technician Flow

```mermaid
flowchart TD
    SA["Super Admin (Platform Owner)"]
    MR["Master Reseller (Custom Domain + Brand)"]
    R1["Reseller / Transporter (White-Label + GSTIN)"]
    D1["Dealer (Coin Wallet + Razorpay Invoices)"]
    SD["Sub-Dealer (Limited RBAC Role)"]
    TECH["Field Technician (JobSheets + Fitment Certs)"]
    CRM["Support / Calling Desk (Enquiry + Tickets + Exotel)"]
    C1["Fleet Company (Full 24-Category Reports)"]
    C2["School / EV Fleet (AIS-140 / BMS / Elock)"]
    C3["Personal User (Simple 5-Action UX)"]

    SA -->|"Allocate Coins + Plans"| MR
    SA -->|"Direct Partner"| R1
    MR -->|"Create Sub-Account"| D1
    R1 -->|"Assign Stock & Roles"| D1
    D1 -->|"Sub-Dealer"| SD
    D1 -->|"Assign JobSheet (Install/SIM/Wire/Cash)"| TECH
    SA & R1 & D1 -.->|"Raise/Answer Tickets + Broadcast Pop-up"| CRM
    D1 -->|"Activate/Renew (-1 Coin / Invoice)"| C1
    SD -->|"AIS-140 Cert (3 Copies)"| C2
    D1 -->|"Quick Add (Personal Mode)"| C3
```

---

### Diagram 4: Geofence, KML & POI Engine (Tolerance + Transit Time)

```mermaid
flowchart LR
    PT["New GPS Point (lat, lng, speed)"] --> BUF["Tolerance Buffer (default 100m)"]
    BUF --> CHECK{"Spatial Check (PostGIS)"}
    CHECK -->|"Inside POI Radius"| POI["Arrival / Departure / Stay Log (Save Address Cache!)"]
    CHECK -->|"Area Fence"| AREA["Entry / Exit Log + Relative Label ('6.2 km from Depot')"]
    CHECK -->|"Stay-In Breach"| SI["Exit Violation + Siren Alert"]
    CHECK -->|"Stay-Away / Risky"| SA["Restricted Entry + Panic Option"]
    CHECK -->|"Corridor / KML Route"| COR["Path Deviation / Speed Limit / Transit Time (1-30d)"]
    POI & AREA & SI & SA & COR --> OUT["Alert Engine + Geofence Trip Reports + Email/WA"]
```

---

### Diagram 5: Device, SIM, Vehicle & Billing Lifecycle

```mermaid
stateDiagram-v2
    [*] --> DeviceStock: Bulk Import IMEI + Model/Protocol
    DeviceStock --> SimPaired: Map Primary/Secondary M2M SIM + APN
    SimPaired --> DealerStock: Assign to Dealer / Technician
    DealerStock --> JobAssigned: Create JobSheet (New Install / Wire)
    JobAssigned --> FitmentDone: Upload FitmentImage 1-4 + Generate AIS-140 Cert
    FitmentDone --> ActivePaid: Deduct Coin / Razorpay GST Invoice Paid
    ActivePaid --> ExpiringSoon: 30 / 15 / 7 Days Alert
    ExpiringSoon --> ActivePaid: Renewal + Auto-Extend
    ExpiringSoon --> GracePeriod: Expired (Read-Only Warning)
    GracePeriod --> ActivePaid: Late Renewal
    GracePeriod --> Suspended: Grace Over (Tracking Locked)
    Suspended --> ActivePaid: Recharge Done
    ActivePaid --> Maintenance: SIM / Device Change JobSheet
    Maintenance --> ActivePaid: New Device Mapped
```

---

### Diagram 6: Core Database Blueprint (ER Diagram)

```mermaid
erDiagram
    TENANTS ||--o{ TENANTS : "parent-child"
    TENANTS ||--o{ ROLES : "defines"
    ROLES ||--o{ ROLE_AUTHORITIES : "150+ flags"
    TENANTS ||--o{ USERS : "contains"
    TENANTS ||--|| COIN_WALLETS : "owns"
    COIN_WALLETS ||--o{ COIN_TRANSACTIONS : "ledger"
    TENANTS ||--o{ INVOICES : "GST/Razorpay"
    TENANTS ||--o{ ANNOUNCEMENTS : "broadcasts"
    TENANTS ||--o{ ENQUIRIES : "CRM leads"
    TENANTS ||--o{ SUPPORT_TICKETS : "tracks"
    TENANTS ||--o{ CUSTOM_FIELDS : "dynamic schema"

    DEVICES ||--o{ SIM_CARDS : "primary/secondary"
    DEVICES ||--o| VEHICLES : "installed"
    DEVICES ||--o{ FITMENT_CERTS : "AIS-140 copies"
    VEHICLES ||--o{ JOB_SHEETS : "technician tasks"
    VEHICLES ||--o{ DOCUMENTS : "RC/Ins/PUC/DL"
    VEHICLES ||--o{ POSITIONS : "TimescaleDB"
    VEHICLES ||--o{ TRIPS : "summaries"
    VEHICLES ||--o{ ALERTS : "27+ types"
    ALERT_RULES ||--o{ ALERTS : "token templates"
    TENANTS ||--o{ GEOFENCES : "KML/PostGIS"
    TENANTS ||--o{ POIS : "landmarks"
    USERS ||--o{ CALL_LOGS : "Exotel/CRM"

    TENANTS {
        uuid id PK
        uuid parent_id FK
        string type "ADMIN/RESELLER/DEALER/CLIENT"
        string custom_domain
        string gstin
        int data_restriction_days
        int nearest_poi_radius_m
        json theme_tokens
    }
    POSITIONS {
        timestamptz recorded_at PK
        uuid vehicle_id FK
        float lat
        float lng
        float speed
        bool ignition
        json sensors "ac/door/fuel/temp/volt/bms/obd"
    }
    ALERTS {
        uuid id PK
        uuid vehicle_id FK
        string type "OVERSPEED/JAMMING/TOW/SOS/etc"
        string category "STANDARD/AI"
        json rendered_channels "push/wa/sms/email"
        string ack_status "NEW/SEEN/RESOLVED"
    }
    JOB_SHEETS {
        uuid id PK
        uuid vehicle_id FK
        uuid technician_id FK
        string job_type "INSTALL/SIM/DEVICE/WIRE/PAY/DOC"
        string status "PENDING/COMPLETED"
        json images
    }
```

---

### Diagram 7: Exact Verified UI/UX Wireframe (Fleettrack `56px` Topbar + Millitrack Playback + TrackoBit Admin)

#### Screen A — Live Vehicle Drawer (`500px / 866px` Split on 1366px Desktop)
```text
+---------------------------------------------------------------------------------+
| [Logo]  Vehicles* | Map View | Report | Alerts | Driver | GeoFences | Tolls | Acct | [Search] [EN/HI/TA] |
+------------------------------------+--------------------------------------------+
| <-- Live   TN36 XX 0000  [REC]     | [Layers]                           [Pin]   |
| +--------------------------------+ | [Info]         GOOGLE / OLA MAP            |
| | [3D Van] 6.2 km from GeoFence: | | [Traffic]      (Teardrop 3D vehicles       |
| |   Coimbatore Hub (clickable)   | | [Cluster*]      + blue numeric clusters    |
| | Status: Parked  [ODO: 45,210]  | | [Route]         + Geofence overlay)        |
| | Today: 112 km     [44s ago]    | | [Refresh!]                                 |
| +--------------------------------+ |                                   [Target] |
| [Custom] (22 Dec) [21 Dec] [20 Dec]|                                    [+][-]  |
| +-------+-------+-------+--------+ | +----------------------------------------+ |
| |Playbk |AvgSpd |MaxSpd |OvrSpd  | | | PLAYBACK OVERLAY (Millitrack style)    | |
| |112 km |38 kmh |74 kmh | 4 km   | | | [>||] ====o========= [1x..5x] [X Exit] | |
| +-------+-------+-------+--------+ | | Dist: 112 km | From: 06:00 | To: 18:10 | |
| |Moving |Parked |Idling | Stops  | | +----------------------------------------+ |
| |03h20m |07h10m |00h42m |   6    | |                                            |
| +-------+-------+-------+--------+ | *Alerts Tab: [Alerts | AI Alerts]          |
| |Bat 92%|Eng ON |SecOff | A/C ON | |  with inline wallet banner:                |
| |FuelCon|Fill L |TheftL |Mileage | |  "SMS/WhatsApp uses wallet. Tap recharge" |
| |ExtVolt|GeoEvt |CallDrv|Temp/Hum| |                                            |
| +-------+-------+-------+--------+ | *Dealer/Admin Menu lives cleanly under     |
| [... Quick Sheet: 3x3 Actions]     |  Account/Manage toggle (hidden for end     |
| [SafePark][Immobilize][LiveShare]  |  personal users -> zero clutter!)          |
| [Expenses][  Fuel    ][Reminder ]  |                                            |
| [  Edit  ][ Playback ][New Fence]  |                                            |
+------------------------------------+--------------------------------------------+
```

---

## 4. Recommended Tech Stack & Cost Strategy

### Crucial Frontend Decision: **Next.js (React)** vs **Flutter Web**
Fleettrack ne **Flutter Web (CanvasKit)** use kiya hai — ye dikhne me bahut sleek lagta hai aur mobile app ke saath code share karta hai, **lekin**:

| Factor | **Next.js (React + Tailwind)** *(Recommended for Web!)* | **Flutter Web (CanvasKit)** |
|---|---|---|
| Initial Load & Speed | **Super Fast** (~150–400 KB) | Heavy (~2.5–4 MB CanvasKit download) |
| Copy/Paste Tables & Reports | **Native Browser** (dealers love copying IMEI/plate rows!) | Limited / tricky inside canvas |
| SEO (White-Label Landing Pages) | **Excellent** | Poor |
| White-Label Custom CSS Domains | **Trivial** (CSS variables per domain!) | Rebuild / complex config |
| Mobile App (Android / iOS) | Separate **Flutter App** (sharing REST/WS API!) | Same codebase |

**Developer Recommendation:** **Web = Next.js + TypeScript + Tailwind + shadcn/ui** (designed with Fleettrack's EXACT `Nunito` font, `56px` topbar, `#FAFAFA` pill inputs, 3×3 modal & 23-tile KPI grid!) + **Mobile App = Flutter** (Android/iOS + white-label build flavors + native Self-Diagnosis + Push Siren!).

### Full Backend & Infra Stack
- **GPS Ingestion:** **Traccar Engine** (MVP — 200+ protocols day-1!) → Custom **Go/Node TCP** microservice for high-scale (`50k+` devices) & native **AIS-140 / NavIC** Dual-IP parser.
- **API & Realtime:** **NestJS (TypeScript)** + **Socket.IO** + **BullMQ (Redis)**.
- **Database:** **PostgreSQL + TimescaleDB + PostGIS** + **Redis** (live state & geocoder cache).
- **Maps Engine:** **MapLibre GL / Leaflet** (provider-agnostic!) — switch between **Ola Maps** (`5M free calls/mo`, ~50% lower India paid tier), **Self-hosted OSM** (`₹0` license), **Mappls** (enterprise India), or **Google Maps** (bring-your-own-key option).
- **Geocoding Bill Saver (80–90% savings!):** Grid-cell Redis cache + **Geofence-relative label** (*"6.2 kms from GeoFence: Depot"* — saves API call AND looks way smarter to users!) + TrackoBit-style `Min Distance For Address` threshold.
- **Comms & Payments:** **FCM** (Push + custom sound channels), **WhatsApp Business Cloud API**, **MSG91** (DLT SMS), **Telegram Bot API**, **Exotel/Knowlarity** (Click-to-Call + recording), **Razorpay** (UPI/Cards/GST invoices).
- **Hosting:** **Docker + AWS Mumbai (`ap-south-1`)** or **E2E Networks India** (India data residency!) + Cloudflare R2 / S3.

---

## 5. Phased Roadmap (Smart Launch Order)

```mermaid
flowchart LR
    P1["Phase 1: Core MVP (8-10 Wks)"] --> P2["Phase 2: Dealer & Calling Scale (6-8 Wks)"]
    P2 --> P3["Phase 3: Enterprise, EV & AI (8-12 Wks)"]
```

### Phase 1 — Revenue-Ready MVP (8–10 Weeks)
- Fleettrack-inspired **56px Topbar Web App** (Next.js, `Nunito`, Light/Dark, EN/HI/TA) + **Flutter App**
- Auth + Basic White-Label Theme (Domain, Logo, Color Token)
- **Vehicles List + 3×3 Quick Sheet + `500/866` Live Drawer (23-tile KPI grid)** + Donut Summary + Map Clustering + `44s ago` pill + Bottom Playback Bar (`1x–5x`)
- **Device & SIM Inventory** (Single + Bulk CSV, APN presets, 12-field device form) + **Document Vault** (RC/Ins/PUC/DL expiry)
- **18 Core Event Types + Custom Rule Builder** (11 message tokens, Push/Sound/WhatsApp/SMS/Email + Wallet balance banner!)
- **Geofences (Circle/Polygon/KML/Tolerance) + POI** + **Top 12 Reports** (Activity, Trip, Stop, Idle, Overspeed, Geofence, POI, Distance, Alert, Ignition/AC, Docs, Event Logs) with PDF/Excel/Email modal
- **Safe Immobilizer** (speed `< 5 km/h` + OTP) + **Scheduled Safe Parking** + **Self-Diagnosis Tool** (Web + Mobile) + Support (WhatsApp/Call/Email)

### Phase 2 — Reseller, Dealer, Calling & Billing Powerhouse (6–8 Weeks)
- Full **Multi-Tier `Transporter`/Dealer Hierarchy** + **150+ RBAC `*_AUTHORITY` Matrix** (presets + clone role!)
- **Coin Banking Ledger** + **GST Invoices + Razorpay** + Subscription Expiry / Grace / Auto-Suspend + Payment Set-Off
- **Technician App & JobSheets** (7 job types) + **AIS-140 Fitment Certificate** (3 copies + 4 photos!)
- **CRM & Calling Desk:** `Enquiry` pipeline, **Click-to-Call** (Exotel/Knowlarity) + recordings, **Raise/Answer Tickets** (6 types + SLA), **Broadcast Pop-up Announcements** (`HOURS`/`DAYS`, `TEXT`/`IMAGE`)
- **Custom Fields** dynamic schema + **Global `Ctrl+K` Screen Search**
- **Scheduled Automated Reports** (Morning PDF digest) + **Driver R.A.G. Scorecards** + **Expense & Maintenance** + **Toll Summary** + **Google Map API Usage Report**

### Phase 3 — Enterprise, EV & "And More" (8–12 Weeks)
- Native **AIS-140 / NavIC** Dual-IP Parser & Compliance Hub
- **Fuel Calibration + Fill/Drain Theft** + **Cold-Chain Temp & Humidity** + **Elock** + **Tire/TPMS** + **AdBlue / Eye Sensor / OBD-CAN**
- **EV / BMS Module** (`SOC vs Time`, Battery Temp/Fault, Charging Pattern)
- **Video Telematics (`AI Alerts` tab):** 4G Dashcam Live Stream, ADAS/DMS Clips, Driver Fatigue
- **India Govt Hooks:** VAHAN (RC), SARATHI/Parivahan (License), FASTag, E-Way Bill + **SIM-Based Tracking Fallback** + Open REST/Webhook API

---

## 6. Ab Shuru Karne Ke Liye 3 Quick Decisions

Ab jab chaaron logged-in portals ka **exact X-ray** ho chuka hai, aap bata dein to hum seedha **`e:\SOFTWARE`** me project banana start kar dein:

1. **Primary Launch Target:** Personal (car/bike), Commercial Fleets, ya B2B Reseller/Dealer network — aur kya **AIS-140 Fitment Certificate + NavIC** Phase 1 me hi chahiye?
2. **GPS Backend Engine:** **Traccar Engine** ko fast ingestion gateway banayein *(recommended — 4–6 months bachata hai)* ya custom Go/Node parser?
3. **First Code Milestone in `e:\SOFTWARE`:**
   - **Option A:** Interactive **Fleettrack-style Next.js Web Prototype** (56px top bar, Vehicles list, 3×3 modal, 23-tile Live Drawer, Playback, `Alerts | AI Alerts`, GeoFences, Coin Wallet & Dealer Panel — dummy live moving trucks ke saath!)
   - **Option B:** **Backend + PostgreSQL/TimescaleDB/PostGIS + Docker + Traccar** foundation pehle setup karein?
   - **Brand Theme:** Default color Fleettrack red (`#C62828`), Millitrack indigo (`#361DDB`), ya aapka apna brand color + naam?

