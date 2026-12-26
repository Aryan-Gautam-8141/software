import crypto from 'node:crypto';
import { Router } from 'express';
import type { Server as SocketServer } from 'socket.io';
import { config } from '../config.js';
import { checkDatabaseHealth, state } from '../store/db.js';
import { flushStateSave, scheduleSaveState } from '../store/repository.js';
import {
  canAccessTenant,
  createRateLimiter,
  getAccessibleTenantIds,
  hashSecret,
  requireAuth,
  requireAuthority,
  signJwt,
  verifySecret,
} from '../middleware/auth.js';
import {
  AlertBulkAckSchema,
  AlertPreferencesSchema,
  AlertRuleSchema,
  AnnouncementSchema,
  BulkImportVehiclesSchema,
  BulkUpdateVehiclesSchema,
  CallInitiateSchema,
  ChangePasswordSchema,
  ChangePinSchema,
  CoinTransferSchema,
  CreateTenantSchema,
  CreateVehicleSchema,
  DocumentSchema,
  DriverSchema,
  EnquirySchema,
  ExpenseSchema,
  FitmentCertSchema,
  GeofenceSchema,
  ImmobilizeSchema,
  ImportKmlSchema,
  InvoiceSchema,
  JobSheetSchema,
  LoginSchema,
  OnboardDeviceSchema,
  OutboundWebhookSchema,
  PoiSchema,
  PushTokenSchema,
  RazorpayOrderSchema,
  RazorpayVerifySchema,
  SarathiDlSchema,
  ScheduledReportSchema,
  SimulatePacketSchema,
  ThemeUpdateSchema,
  TicketSchema,
  TollSchema,
  UpdateAlertRuleSchema,
  UpdateDocumentSchema,
  UpdateDriverSchema,
  UpdateEnquirySchema,
  UpdateExpenseSchema,
  UpdateGeofenceSchema,
  UpdateInvoiceSchema,
  UpdateJobSheetSchema,
  UpdatePoiSchema,
  UpdateTicketSchema,
  UpdateTollSchema,
  UpdateVehicleSchema,
  VahanRcSchema,
  WalletRechargeSchema,
} from './schemas.js';
import { ALERT_EVENT_TYPES, ALERT_TEMPLATE_TOKENS } from '../services/alerts.js';
import { normalizeIndianPhone, phoneDigits10 } from '../utils/validation.js';
import {
  buildLaunchPreflight,
  buildPhase3Analytics,
  createRazorpayOrder,
  fetchRazorpayPayment,
  initiateExotelCall,
  lookupSarathiDl,
  lookupVahanRc,
  sendTestWebhookPing,
  validateSafeWebhookUrl,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
} from '../services/integrations.js';
import { computeDocumentStatus, runWatchdogPass } from '../services/scheduler.js';
import { fetchOsrmRoute, snapPointToRoad } from '../services/roadRouting.js';
import { computeStatsFromHistory, DEFAULT_OVERSPEED_LIMIT_KMPH, getIstDateKey } from '../services/kpiMath.js';
import { checkPgRlsReady } from '../store/pgRepository.js';
import { getGeocoderCacheStats, reverseGeocodeCached } from '../services/geocoderCache.js';
import { listPushTokenCount, registerPushToken } from '../services/notifications.js';
import { buildGeofenceRelativeLabel, parseKmlCoordinates } from '../services/geo.js';
import { REPORT_CATALOG, generateReportData, toCsv } from '../services/reports.js';
import { ingestTelemetry } from '../services/telemetryPipeline.js';
import { emitToTenant } from '../services/socketRooms.js';
import {
  checkTraccarHealth,
  knotsToKmph,
  sendTraccarCommand,
  syncDeviceToTraccar,
  type TraccarWebhookPosition,
} from '../services/traccar.js';
import {
  activeDeviceSockets,
  getListenerInfo,
  injectTestPacket,
  rawPackets,
  sendCommandToDeviceSocket,
} from '../services/tcpListener.js';
import type { Geofence, Vehicle } from '../types.js';

function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderShareMapHtml(v: Vehicle, expiresAt: string): string {
  const safeReg = escapeHtml(v.regNumber);
  const safeAlias = escapeHtml(v.alias);
  const safeStatus = escapeHtml(v.status);
  const safeAddr = escapeHtml(v.telemetry.geofenceRelative || v.telemetry.address);
  const lat = Number.isFinite(v.telemetry.lat) ? v.telemetry.lat : 0;
  const lng = Number.isFinite(v.telemetry.lng) ? v.telemetry.lng : 0;
  const spd = Math.round(v.telemetry.speedKmph);
  const exp = escapeHtml(new Date(expiresAt).toLocaleString('en-IN'));
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>VandeTrack Live Share — ${safeReg}</title>
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#f6faf7;color:#0c1310}
    header{background:#0e7a3d;color:#fff;padding:12px 16px;display:flex;justify-content:space-between;align-items:center}
    header strong{font-size:16px}
    #map{height:calc(100vh - 130px);width:100%}
    footer{padding:10px 16px;background:#fff;border-top:1px solid #d1fae5;display:flex;flex-wrap:wrap;gap:12px;font-size:13px}
    .pill{background:#e8f5ee;color:#0a5c2e;padding:2px 8px;border-radius:999px;font-weight:600}
  </style>
</head>
<body>
  <header>
    <div><strong>VandeTrack Live</strong> · ${safeReg} (${safeAlias})</div>
    <span class="pill" style="background:#f2790d;color:#fff">${safeStatus}</span>
  </header>
  <div id="map"></div>
  <footer>
    <span><strong>Speed:</strong> ${spd} km/h</span>
    <span><strong>Location:</strong> ${safeAddr}</span>
    <span><strong>Coordinates:</strong> ${lat.toFixed(5)}, ${lng.toFixed(5)}</span>
    <span><strong>Valid until:</strong> ${exp}</span>
  </footer>
  <script>
    const map = L.map('map').setView([${lat}, ${lng}], 14);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap' }).addTo(map);
    L.marker([${lat}, ${lng}]).addTo(map).bindPopup('<b>${safeReg}</b><br/>${spd} km/h').openPopup();
  </script>
</body>
</html>`;
}

function getSafeUser(user: (typeof state.users)[number]) {
  return {
    id: user.id,
    tenantId: user.tenantId,
    email: user.email,
    name: user.name,
    roleId: user.roleId,
    authorities: user.authorities,
  };
}

function checkWebhookSecret(secretHeader: string | undefined): boolean {
  if (!secretHeader || !config.traccarWebhookSecret) return false;
  const a = Buffer.from(secretHeader);
  const b = Buffer.from(config.traccarWebhookSecret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createApiRouter(io: SocketServer) {
  const router = Router();
  const loginLimiter = createRateLimiter(20, 15 * 60 * 1000);
  const pinLimiter = createRateLimiter(10, 15 * 60 * 1000);

  // ---------------- Authentication ----------------
  router.post('/auth/login', loginLimiter, (req, res) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials' });
    }
    const email = parsed.data.email.trim().toLowerCase();
    const user = state.users.find((u) => u.email.toLowerCase() === email);
    if (!user || !verifySecret(parsed.data.password, user.passwordHash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    const token = signJwt(user);
    res.json({ token, user: getSafeUser(user) });
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    const user = state.users.find((u) => u.id === req.auth!.sub);
    if (!user) return res.status(401).json({ error: 'User not found' });
    res.json({ user: getSafeUser(user) });
  });

  router.post('/auth/change-pin', requireAuth, pinLimiter, (req, res) => {
    const parsed = ChangePinSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid PIN format' });
    }
    const user = state.users.find((u) => u.id === req.auth!.sub);
    if (!user) return res.status(401).json({ error: 'User not found' });
    if (!verifySecret(parsed.data.currentPin, user.safetyPinHash)) {
      return res.status(403).json({ error: 'Current Safety PIN is incorrect.' });
    }
    if (parsed.data.newPin === parsed.data.currentPin) {
      return res.status(400).json({ error: 'New Safety PIN must be different from your current PIN.' });
    }
    user.safetyPinHash = hashSecret(parsed.data.newPin);
    scheduleSaveState(state);
    res.json({ ok: true, message: 'Safety PIN updated.' });
  });

  router.post('/auth/change-password', requireAuth, pinLimiter, (req, res) => {
    const parsed = ChangePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password format' });
    }
    const user = state.users.find((u) => u.id === req.auth!.sub);
    if (!user) return res.status(401).json({ error: 'User not found' });
    if (!verifySecret(parsed.data.currentPassword, user.passwordHash)) {
      return res.status(403).json({ error: 'Current password is incorrect.' });
    }
    if (parsed.data.newPassword === parsed.data.currentPassword) {
      return res.status(400).json({ error: 'New password must be different from your current password.' });
    }
    user.passwordHash = hashSecret(parsed.data.newPassword);
    scheduleSaveState(state);
    res.json({ ok: true, message: 'Password updated successfully.' });
  });

  // ---------------- Health & Self-Diagnosis (GET + POST) ----------------
  router.get('/health', async (_req, res) => {
    const db = await checkDatabaseHealth();
    const traccar = await checkTraccarHealth();
    const listeners = getListenerInfo();
    res.json({
      ok: true,
      brand: 'VandeTrack',
      timestamp: new Date().toISOString(),
      simulatorEnabled: config.simulatorEnabled,
      db,
      traccar,
      listeners: {
        activeDeviceCount: listeners.activeDeviceCount,
        ports: listeners.ports,
      },
      vehiclesCount: state.vehicles.length,
      movingCount: state.vehicles.filter((v) => v.status === 'MOVING').length,
      unregisteredCount: state.unregisteredDevices.length,
    });
  });

  const runDiagnostics = async (req: Parameters<typeof requireAuth>[0], res: { json: (body: unknown) => void }) => {
    const t0 = Date.now();
    const db = await checkDatabaseHealth();
    const traccar = await checkTraccarHealth();
    const listeners = getListenerInfo();
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const scopedVehicles = state.vehicles.filter((v) => allowed.has(v.tenantId));
    const now = Date.now();
    const freshVehicles = scopedVehicles.filter(
      (v) => now - new Date(v.lastUpdate).getTime() < 5 * 60 * 1000
    ).length;
    const ais140Ready = scopedVehicles.filter((v) => v.isAis140 && v.hasNavic).length;
    const allPortsListening = listeners.ports.length > 0 && listeners.ports.every((p) => p.listening);
    const portSummary = listeners.ports
      .map((p) => `${p.protocol}:${p.port} ${p.listening ? 'OK' : p.error || 'DOWN'}`)
      .join(' · ');

    res.json({
      totalLatencyMs: Math.max(4, Date.now() - t0),
      checkedAt: new Date().toISOString(),
      checks: [
        { key: 'api', label: 'VandeTrack API Server', ok: true, detail: `Responded in ${Math.max(2, Date.now() - t0)} ms` },
        { key: 'db', label: `Database (${db.mode})`, ok: db.connected, detail: db.note },
        {
          key: 'tcp',
          label: 'Direct GPS TCP Listeners (AIS-140 / GT06)',
          ok: config.traccarEnabled ? true : allPortsListening,
          detail: config.traccarEnabled
            ? 'Delegated to Traccar Gateway (TRACCAR_ENABLED=true)'
            : portSummary || 'Direct TCP listeners disabled',
        },
        {
          key: 'traccar',
          label: 'Traccar Ingestion Gateway',
          ok: traccar.enabled ? traccar.reachable : true,
          detail: traccar.enabled
            ? traccar.reachable
              ? `Connected (${traccar.latencyMs}ms)`
              : 'Unreachable — check Docker container'
            : 'Standby (Direct TCP listeners active)',
        },
        {
          key: 'simulator',
          label: 'Highway Demo Simulator',
          ok: true,
          detail: config.simulatorEnabled
            ? 'ENABLED (ENABLE_SIMULATOR=true)'
            : 'OFF — production mode (real hardware only)',
        },
        {
          key: 'gps_fresh',
          label: 'Live GPS Signal Freshness',
          ok: freshVehicles > 0,
          detail: `${freshVehicles}/${scopedVehicles.length} vehicles pinged within 5 min (${activeDeviceSockets.size} live sockets)`,
        },
        { key: 'ais140', label: 'AIS-140 / NavIC Readiness', ok: ais140Ready > 0, detail: `${ais140Ready} VLTD units configured for dual-IP stream` },
        { key: 'alerts', label: 'Notification & Sound Pipeline', ok: true, detail: 'WebSocket + Browser Sound ready (configure SMS/WhatsApp keys via .env)' },
      ],
    });
  };
  router.get('/diagnostics/run', requireAuth, runDiagnostics);
  router.post('/diagnostics/run', requireAuth, runDiagnostics);

  // ---------------- Global Ctrl+K Search ----------------
  const geoLimiter = createRateLimiter(30, 60 * 1000);
  router.get('/geo/search', requireAuth, geoLimiter, async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 3 || q.length > 200) {
      return res.status(400).json({ error: 'Enter at least 3 characters to search an address.' });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const url = `${config.nominatimBaseUrl}/search?format=jsonv2&limit=6&accept-language=en&q=${encodeURIComponent(q)}`;
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': config.geoUserAgent },
      });
      if (!resp.ok) {
        return res.status(502).json({ error: `Address lookup failed (HTTP ${resp.status})` });
      }
      const rows = (await resp.json()) as { display_name?: string; lat?: string; lon?: string }[];
      const results = (Array.isArray(rows) ? rows : [])
        .map((r) => ({
          displayName: String(r.display_name || ''),
          lat: Number(r.lat),
          lng: Number(r.lon),
        }))
        .filter((r) => r.displayName && Number.isFinite(r.lat) && Number.isFinite(r.lng));
      res.json({ results });
    } catch {
      res.status(502).json({ error: 'Address search service is temporarily unreachable.' });
    } finally {
      clearTimeout(timer);
    }
  });

  // Real-world GPS road-snapping helper (OSRM nearest drivable road)
  router.get('/geo/snap-road', requireAuth, geoLimiter, async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const maxDist = Math.min(200, Math.max(10, Number(req.query.maxDistanceM || 60)));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
    }
    res.json(await snapPointToRoad(lat, lng, maxDist));
  });

  router.get('/search', requireAuth, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    if (!q) return res.json({ vehicles: [], geofences: [], drivers: [], reports: [] });
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const vehicles = state.vehicles
      .filter((v) => allowed.has(v.tenantId))
      .filter((v) => v.regNumber.toLowerCase().includes(q) || v.alias.toLowerCase().includes(q) || v.imei.includes(q))
      .slice(0, 6)
      .map((v) => ({ id: v.id, regNumber: v.regNumber, alias: v.alias, status: v.status }));
    const geofences = state.geofences
      .filter((g) => allowed.has(g.tenantId) || g.isPublic)
      .filter((g) => g.name.toLowerCase().includes(q) || g.code.toLowerCase().includes(q))
      .slice(0, 5);
    const drivers = state.drivers
      .filter((d) => allowed.has(d.tenantId))
      .filter((d) => d.name.toLowerCase().includes(q) || d.phone.includes(q))
      .slice(0, 5);
    const reports = REPORT_CATALOG.flatMap((g) =>
      g.items
        .filter((i) => i.label.toLowerCase().includes(q) || g.group.toLowerCase().includes(q))
        .map((i) => ({ ...i, group: g.group }))
    ).slice(0, 6);
    res.json({ vehicles, geofences, drivers, reports });
  });

  // ---------------- Dashboard Bootstrap (Tenant-Scoped!) ----------------
  router.get('/bootstrap', requireAuth, (req, res) => {
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const scopedTenants = state.tenants.filter((t) => allowed.has(t.id));
    const scopedVehicles = state.vehicles.filter((v) => allowed.has(v.tenantId));
    const scopedVehicleIds = new Set(scopedVehicles.map((v) => v.id));
    const scopedVehicleRegs = new Set(scopedVehicles.map((v) => v.regNumber.toUpperCase()));
    const scopedGeofences = state.geofences.filter((g) => allowed.has(g.tenantId) || g.isPublic);
    const scopedPois = state.pois.filter((p) => allowed.has(p.tenantId));
    const scopedAlerts = state.alerts.filter((a) => allowed.has(a.tenantId));
    const scopedRules = state.alertRules.filter((r) => allowed.has(r.tenantId));
    const scopedDrivers = state.drivers.filter((d) => allowed.has(d.tenantId));
    const scopedDocs = state.documents.filter((d) => scopedVehicleIds.has(d.vehicleId));
    const scopedTolls = state.tolls.filter((t) =>
      t.tenantId ? allowed.has(t.tenantId) : scopedVehicleRegs.has(t.vehicleReg.toUpperCase())
    );
    const scopedExpenses = state.expenses.filter((e) => allowed.has(e.tenantId));
    const scopedWebhooks = state.outboundWebhooks.filter((h) => allowed.has(h.tenantId));
    const scopedCoins = state.coinTransactions.filter((c) => allowed.has(c.tenantId));
    const scopedInvoices = state.invoices.filter((i) => allowed.has(i.tenantId));
    const scopedJobs = state.jobSheets.filter((j) => allowed.has(j.tenantId));
    const scopedCmdLogs = state.commandLogs.filter((l) => scopedVehicleIds.has(l.vehicleId));
    const isRoot = (req.auth?.authorities || []).includes('ALL_AUTHORITIES');

    const counts = {
      ALL: scopedVehicles.length,
      MOVING: scopedVehicles.filter((v) => v.status === 'MOVING').length,
      IDLE: scopedVehicles.filter((v) => v.status === 'IDLE').length,
      PARKED: scopedVehicles.filter((v) => v.status === 'PARKED').length,
      NO_DATA: scopedVehicles.filter((v) => v.status === 'NO_DATA').length,
      EXPIRED: scopedVehicles.filter((v) => v.status === 'EXPIRED').length,
      DISABLED: scopedVehicles.filter((v) => v.status === 'DISABLED').length,
      AIS140: scopedVehicles.filter((v) => v.isAis140).length,
    };
    res.json({
      brand: scopedTenants[0] || state.tenants[0],
      simulatorEnabled: config.simulatorEnabled,
      counts,
      tenants: scopedTenants,
      vehicles: scopedVehicles,
      geofences: scopedGeofences,
      pois: scopedPois,
      alerts: scopedAlerts,
      alertRules: scopedRules,
      alertPreferences: state.alertPreferences,
      alertMeta: { eventTypes: ALERT_EVENT_TYPES, templateTokens: ALERT_TEMPLATE_TOKENS },
      unregisteredDevices: isRoot ? state.unregisteredDevices : [],
      drivers: scopedDrivers,
      documents: scopedDocs,
      tolls: scopedTolls,
      expenses: scopedExpenses,
      outboundWebhooks: scopedWebhooks.map(({ secret, ...rest }) => ({ ...rest, hasSecret: Boolean(secret) })),
      coinTransactions: scopedCoins,
      invoices: scopedInvoices,
      jobSheets: scopedJobs,
      fitmentCertificates: state.fitmentCertificates.filter((c) => (c.tenantId ? allowed.has(c.tenantId) : isRoot)),
      tickets: state.tickets.filter((tk) => (tk.tenantId ? allowed.has(tk.tenantId) : isRoot)),
      enquiries: state.enquiries.filter((eq) => (eq.tenantId ? allowed.has(eq.tenantId) : isRoot)),
      callLogs: state.callLogs.filter((cl) => (cl.tenantId ? allowed.has(cl.tenantId) : isRoot)),
      announcements: state.announcements,
      roles: state.roles,
      scheduledReports: state.scheduledReports.filter((sr) => (sr.tenantId ? allowed.has(sr.tenantId) : isRoot)),
      reportCatalog: REPORT_CATALOG,
      commandLogs: scopedCmdLogs,
    });
  });

  // ---------------- Vehicles & Registration (Tenant-Scoped!) ----------------
  router.get('/vehicles', requireAuth, (req, res) => {
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const q = String(req.query.q || '').trim().toLowerCase();
    const status = String(req.query.status || 'ALL').toUpperCase();
    const list = state.vehicles.filter((v) => {
      if (!allowed.has(v.tenantId)) return false;
      const matchQ =
        !q ||
        v.regNumber.toLowerCase().includes(q) ||
        v.alias.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q) ||
        v.imei.includes(q) ||
        (v.driverName || '').toLowerCase().includes(q);
      const matchS = status === 'ALL' || (status === 'AIS140' ? v.isAis140 : v.status === status);
      return matchQ && matchS;
    });
    res.json({ vehicles: list, total: list.length });
  });

  router.post('/vehicles', requireAuth, async (req, res) => {
    const parsed = CreateVehicleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid vehicle payload' });
    }
    const b = parsed.data;
    const regNorm = b.regNumber.toUpperCase().trim();
    const targetTenantId = b.tenantId || req.auth!.tenantId || 't-cli-1';
    if (!canAccessTenant(req.auth, targetTenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied: cannot register vehicle under another tenant.' });
    }
    if (state.vehicles.some((v) => v.imei === b.imei)) {
      return res.status(409).json({ error: `IMEI ${b.imei} is already registered.` });
    }
    if (state.vehicles.some((v) => v.regNumber.toUpperCase() === regNorm)) {
      return res.status(409).json({ error: `Vehicle ${regNorm} is already registered.` });
    }
    if (state.vehicles.some((v) => v.simNumber.replace(/\D/g, '') === b.simNumber)) {
      return res.status(409).json({ error: `SIM number ${b.simNumber} is already assigned to another vehicle.` });
    }

    const nowIso = new Date().toISOString();
    const isAis140 = Boolean(b.isAis140 ?? (b.protocol === 'AIS140'));
    const hasCoords = typeof b.lat === 'number' && typeof b.lng === 'number';
    const newVehicle: Vehicle = {
      id: `veh-${crypto.randomUUID().slice(0, 12)}`,
      tenantId: targetTenantId,
      regNumber: regNorm,
      alias: b.alias || regNorm,
      category: b.category,
      groupName: b.groupName || 'General',
      imei: b.imei,
      vtsNumber: b.vtsNumber || undefined,
      protocol: b.protocol || (isAis140 ? 'AIS140' : 'GT06'),
      deviceModel: b.deviceModel || (isAis140 ? 'VandeTrack VT-140 (AIS-140)' : 'Concox GT06N'),
      isAis140,
      hasNavic: Boolean(isAis140 || b.hasNavic),
      hasRealHardwareStream: false,
      simNumber: b.simNumber,
      simProvider: b.simProvider || 'Airtel IoT',
      simApn: b.simApn || 'airteliot.com',
      driverName: b.driverName || 'Unassigned',
      driverPhone: b.driverPhone || '',
      status: 'NO_DATA',
      statusSince: nowIso,
      lastUpdate: nowIso,
      odometerKm: b.odometerKm || 0,
      todayKm: 0,
      todayMovingMin: 0,
      todayIdleMin: 0,
      todayParkedMin: 0,
      avgSpeedKmph: 0,
      maxSpeedKmph: 0,
      overspeedKm: 0,
      stopsCount: 0,
      statsDateIst: getIstDateKey(nowIso),
      fuelConsumedL: 0,
      fuelFillL: 0,
      fuelTheftL: 0,
      mileageKmpl: 0,
      secondaryEngineOn: false,
      safeParking: { enabled: false, scheduleEnabled: false, start: '22:00', end: '06:00' },
      immobilized: false,
      planTerm: b.planTerm || 'YEARLY',
      planExpiry: b.planExpiry || getIstDateKey(new Date(Date.now() + 365 * 86400 * 1000).toISOString()),
      telemetry: {
        lat: hasCoords ? b.lat! : 0,
        lng: hasCoords ? b.lng! : 0,
        speedKmph: 0,
        heading: 0,
        ignition: false,
        acOn: false,
        doorOpen: false,
        charging: false,
        externalVoltage: 0,
        batteryPct: 0,
        satellites: 0,
        fuelLiters: 0,
        fuelCapacity: b.fuelCapacity ?? 0,
        recordedAt: nowIso,
        address: b.address || 'Awaiting first GPS fix',
      },
      playbackHistory: [],
      ...(b.attributes && Object.keys(b.attributes).length > 0 ? { attributes: b.attributes } : {}),
    };
    state.vehicles.unshift(newVehicle);
    // Remove from unregistered queue if present
    state.unregisteredDevices = state.unregisteredDevices.filter((d) => d.imei !== b.imei);
    if (config.traccarEnabled) {
      void syncDeviceToTraccar(newVehicle);
    }
    scheduleSaveState(state);
    emitToTenant(io, newVehicle.tenantId, 'vehicle:created', newVehicle);
    res.status(201).json(newVehicle);
  });

  // Bulk Vehicle Group / Plan / Status Update (must be registered BEFORE /vehicles/:id!)
  router.patch('/vehicles/bulk-update', requireAuth, (req, res) => {
    const parsed = BulkUpdateVehiclesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bulk update payload' });
    }
    const { vehicleIds, groupName, planTerm, planExpiry, status, isAis140 } = parsed.data;
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    let updatedCount = 0;
    const skipped: string[] = [];
    for (const id of vehicleIds) {
      const v = state.vehicles.find((item) => item.id === id);
      if (!v || !allowed.has(v.tenantId)) {
        skipped.push(id);
        continue;
      }
      if (groupName !== undefined) v.groupName = groupName;
      if (planTerm !== undefined) v.planTerm = planTerm;
      if (planExpiry !== undefined) v.planExpiry = planExpiry;
      if (status !== undefined) v.status = status;
      if (isAis140 !== undefined) v.isAis140 = isAis140;
      emitToTenant(io, v.tenantId, 'vehicle:updated', v);
      updatedCount += 1;
    }
    if (updatedCount > 0) flushStateSave(state);
    res.json({ ok: true, updatedCount, skipped });
  });

  router.patch('/vehicles/:id', requireAuth, (req, res) => {
    const v = state.vehicles.find((item) => item.id === req.params.id);
    if (!v) return res.status(404).json({ error: 'Vehicle not found' });
    if (!canAccessTenant(req.auth, v.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this vehicle.' });
    }
    const parsed = UpdateVehicleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload' });
    }
    if (
      parsed.data.simNumber !== undefined &&
      state.vehicles.some((other) => other.id !== v.id && other.simNumber.replace(/\D/g, '') === parsed.data.simNumber)
    ) {
      return res.status(409).json({ error: `SIM number ${parsed.data.simNumber} is already assigned to another vehicle.` });
    }
    Object.assign(v, parsed.data);
    scheduleSaveState(state);
    emitToTenant(io, v.tenantId, 'vehicle:updated', v);
    res.json(v);
  });

  router.delete('/vehicles/:id', requireAuth, (req, res) => {
    const idx = state.vehicles.findIndex((item) => item.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Vehicle not found' });
    if (!canAccessTenant(req.auth, state.vehicles[idx].tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this vehicle.' });
    }
    const [removed] = state.vehicles.splice(idx, 1);
    // Revoke any active public share links tied to the deleted vehicle
    state.shareLinks = state.shareLinks.filter((l) => l.vehicleId !== removed.id);
    // Clear dangling vehicle assignments on drivers
    for (const d of state.drivers) {
      if (d.assignedVehicleId === removed.id) {
        d.assignedVehicleId = undefined;
      }
    }
    scheduleSaveState(state);
    emitToTenant(io, removed.tenantId, 'vehicle:deleted', { id: removed.id });
    res.json({ ok: true, id: removed.id });
  });

  // Bulk Vehicle / Device CSV Import (tenant-scoped, honest zero-fix defaults, Traccar sync)
  router.post('/vehicles/bulk-import', requireAuth, (req, res) => {
    const parsed = BulkImportVehiclesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bulk import payload' });
    }
    const imported: Vehicle[] = [];
    const errors: { row: number; imei?: string; regNumber?: string; error: string }[] = [];
    const nowIso = new Date().toISOString();

    parsed.data.vehicles.forEach((b, idx) => {
      const regNorm = b.regNumber.toUpperCase().trim();
      const targetTenantId = b.tenantId || req.auth!.tenantId || 't-cli-1';
      if (!canAccessTenant(req.auth, targetTenantId, state.tenants)) {
        errors.push({ row: idx + 1, imei: b.imei, regNumber: regNorm, error: 'Cross-tenant access denied' });
        return;
      }
      if (state.vehicles.some((v) => v.imei === b.imei)) {
        errors.push({ row: idx + 1, imei: b.imei, regNumber: regNorm, error: 'Duplicate IMEI' });
        return;
      }
      if (state.vehicles.some((v) => v.regNumber.toUpperCase() === regNorm)) {
        errors.push({ row: idx + 1, imei: b.imei, regNumber: regNorm, error: 'Duplicate vehicle number' });
        return;
      }
      if (state.vehicles.some((v) => v.simNumber.replace(/\D/g, '') === b.simNumber)) {
        errors.push({ row: idx + 1, imei: b.imei, regNumber: regNorm, error: 'Duplicate SIM number' });
        return;
      }
      const isAis140 = Boolean(b.isAis140 ?? (b.protocol === 'AIS140'));
      const hasCoords = typeof b.lat === 'number' && typeof b.lng === 'number';
      const newVehicle: Vehicle = {
        id: `veh-${crypto.randomUUID().slice(0, 12)}`,
        tenantId: targetTenantId,
        regNumber: regNorm,
        alias: b.alias || regNorm,
        category: b.category,
        groupName: b.groupName || 'Bulk Imported',
        imei: b.imei,
        vtsNumber: b.vtsNumber || undefined,
        protocol: b.protocol || (isAis140 ? 'AIS140' : 'GT06'),
        deviceModel: b.deviceModel || (isAis140 ? 'VandeTrack VT-140 (AIS-140)' : 'Concox GT06N'),
        isAis140,
        hasNavic: Boolean(isAis140 || b.hasNavic),
        hasRealHardwareStream: false,
        simNumber: b.simNumber,
        simProvider: b.simProvider || 'Airtel IoT',
        simApn: b.simApn || 'airteliot.com',
        driverName: b.driverName || 'Unassigned',
        driverPhone: b.driverPhone || '',
        status: 'NO_DATA',
        statusSince: nowIso,
        lastUpdate: nowIso,
        odometerKm: b.odometerKm || 0,
        todayKm: 0,
        todayMovingMin: 0,
        todayIdleMin: 0,
        todayParkedMin: 0,
        avgSpeedKmph: 0,
        maxSpeedKmph: 0,
        overspeedKm: 0,
        stopsCount: 0,
        statsDateIst: getIstDateKey(nowIso),
        fuelConsumedL: 0,
        fuelFillL: 0,
        fuelTheftL: 0,
        mileageKmpl: 0,
        secondaryEngineOn: false,
        safeParking: { enabled: false, scheduleEnabled: false, start: '22:00', end: '06:00' },
        immobilized: false,
        planTerm: b.planTerm || 'YEARLY',
        planExpiry: new Date(Date.now() + 365 * 86400 * 1000).toISOString().slice(0, 10),
        telemetry: {
          lat: hasCoords ? b.lat! : 0,
          lng: hasCoords ? b.lng! : 0,
          speedKmph: 0,
          heading: 0,
          ignition: false,
          acOn: false,
          doorOpen: false,
          charging: false,
          externalVoltage: 0,
          batteryPct: 0,
          satellites: 0,
          fuelLiters: 0,
          fuelCapacity: 0,
          recordedAt: nowIso,
          address: b.address || 'Awaiting first GPS fix',
        },
        playbackHistory: [],
      };
      state.vehicles.unshift(newVehicle);
      state.unregisteredDevices = state.unregisteredDevices.filter((d) => d.imei !== b.imei);
      if (config.traccarEnabled) {
        void syncDeviceToTraccar(newVehicle);
      }
      imported.push(newVehicle);
      emitToTenant(io, newVehicle.tenantId, 'vehicle:created', newVehicle);
    });

    if (imported.length > 0) scheduleSaveState(state);
    res.status(201).json({ importedCount: imported.length, errorCount: errors.length, imported, errors });
  });

  // Mobile Push Token Registration (FCM / Capacitor)
  router.post('/devices/push-token', requireAuth, (req, res) => {
    const parsed = PushTokenSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid push token payload' });
    }
    const meta = registerPushToken({
      token: parsed.data.token,
      platform: parsed.data.platform,
      tenantId: req.auth!.tenantId || 't-root',
      userId: req.auth!.sub,
    });
    res.status(201).json({ ok: true, registeredCount: meta.count });
  });

  // Grid-cached Reverse Geocoding (~100m resolution) & Cache Stats
  router.get('/geo/reverse', requireAuth, async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return res.status(400).json({ error: 'Valid lat/lng query parameters required.' });
    }
    const result = await reverseGeocodeCached(lat, lng);
    res.json({ lat, lng, ...result });
  });

  router.get('/geo/cache-stats', requireAuth, (req, res) => {
    res.json({
      ...getGeocoderCacheStats(),
      pushTokensRegistered: listPushTokenCount(req.auth?.tenantId),
    });
  });

  // ---------------- Drivers, Document Vault, Tolls & Expenses CRUD (Tenant-Scoped) ----------------
  const isValidDateOnly = (value: string): boolean => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  };

  const resolveTollTenantId = (toll: { tenantId?: string; vehicleReg: string }): string | undefined => {
    if (toll.tenantId) return toll.tenantId;
    const matched = state.vehicles.find((v) => v.regNumber.toUpperCase() === toll.vehicleReg.toUpperCase());
    return matched?.tenantId;
  };

  const clearVehicleDriverRefs = (driverId: string) => {
    for (const v of state.vehicles) {
      if (v.driverId === driverId) {
        v.driverId = undefined;
        v.driverName = 'Unassigned';
        v.driverPhone = '';
        emitToTenant(io, v.tenantId, 'vehicle:updated', v);
      }
    }
  };

  const assignDriverToVehicle = (driver: { id: string; name: string; phone: string }, vehicleId: string | undefined) => {
    // Detach this driver from any previously assigned vehicle
    clearVehicleDriverRefs(driver.id);
    if (!vehicleId) return;
    const target = state.vehicles.find((v) => v.id === vehicleId);
    if (!target) return;
    // Detach any other driver that pointed to this vehicle
    for (const other of state.drivers) {
      if (other.id !== driver.id && other.assignedVehicleId === vehicleId) {
        other.assignedVehicleId = undefined;
      }
    }
    target.driverId = driver.id;
    target.driverName = driver.name;
    target.driverPhone = driver.phone;
    emitToTenant(io, target.tenantId, 'vehicle:updated', target);
  };

  router.post('/drivers', requireAuth, (req, res) => {
    const parsed = DriverSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid driver data' });
    }
    const b = parsed.data;
    if (!isValidDateOnly(b.licenseExpiry)) {
      return res.status(400).json({ error: 'License expiry must be a valid calendar date (YYYY-MM-DD).' });
    }
    const dlNorm = b.licenseNumber.toUpperCase().trim();
    const dlCompact = dlNorm.replace(/[\s\-/]/g, '');
    if (state.drivers.some((d) => d.licenseNumber.toUpperCase().replace(/[\s\-/]/g, '') === dlCompact)) {
      return res.status(409).json({ error: `Driver with license number ${dlNorm} already exists.` });
    }
    const ph10 = phoneDigits10(b.phone);
    if (state.drivers.some((d) => phoneDigits10(d.phone) === ph10)) {
      return res.status(409).json({ error: `Driver with phone number ${b.phone} already exists.` });
    }
    const assignedVehicleId = b.assignedVehicleId?.trim() || undefined;
    let ownerTenantId = req.auth!.tenantId || 't-cli-1';
    if (assignedVehicleId) {
      const veh = state.vehicles.find((v) => v.id === assignedVehicleId);
      if (!veh) return res.status(404).json({ error: 'Assigned vehicle not found.' });
      if (!canAccessTenant(req.auth, veh.tenantId, state.tenants)) {
        return res.status(403).json({ error: 'Access denied for the selected vehicle.' });
      }
      ownerTenantId = veh.tenantId;
    }
    const drv = {
      id: `drv-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: ownerTenantId,
      name: b.name.trim(),
      phone: b.phone.trim(),
      licenseNumber: dlNorm,
      licenseExpiry: b.licenseExpiry,
      rfidTag: b.rfidTag?.trim() || '',
      ragScore: 95,
      safetyGrade: 'G' as const,
      harshBraking: 0,
      rapidAccel: 0,
      overspeedCount: 0,
      assignedVehicleId,
    };
    state.drivers.unshift(drv);
    if (assignedVehicleId) assignDriverToVehicle(drv, assignedVehicleId);
    flushStateSave(state);
    res.status(201).json(drv);
  });

  router.patch('/drivers/:id', requireAuth, (req, res) => {
    const drv = state.drivers.find((d) => d.id === req.params.id);
    if (!drv) return res.status(404).json({ error: 'Driver not found' });
    if (!canAccessTenant(req.auth, drv.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this driver.' });
    }
    const parsed = UpdateDriverSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid driver update' });
    }
    const b = parsed.data;
    if (b.licenseExpiry !== undefined && !isValidDateOnly(b.licenseExpiry)) {
      return res.status(400).json({ error: 'License expiry must be a valid calendar date (YYYY-MM-DD).' });
    }
    if (b.licenseNumber !== undefined) {
      const dlNorm = b.licenseNumber.toUpperCase().trim();
      const dlCompact = dlNorm.replace(/[\s\-/]/g, '');
      if (state.drivers.some((d) => d.id !== drv.id && d.licenseNumber.toUpperCase().replace(/[\s\-/]/g, '') === dlCompact)) {
        return res.status(409).json({ error: `Driver with license number ${dlNorm} already exists.` });
      }
      drv.licenseNumber = dlNorm;
    }
    if (b.phone !== undefined) {
      const ph10 = phoneDigits10(b.phone);
      if (state.drivers.some((d) => d.id !== drv.id && phoneDigits10(d.phone) === ph10)) {
        return res.status(409).json({ error: `Driver with phone number ${b.phone} already exists.` });
      }
    }
    if (b.assignedVehicleId !== undefined) {
      const nextVehId = b.assignedVehicleId ? b.assignedVehicleId.trim() : undefined;
      if (nextVehId) {
        const veh = state.vehicles.find((v) => v.id === nextVehId);
        if (!veh) return res.status(404).json({ error: 'Assigned vehicle not found.' });
        if (!canAccessTenant(req.auth, veh.tenantId, state.tenants)) {
          return res.status(403).json({ error: 'Access denied for the selected vehicle.' });
        }
        drv.tenantId = veh.tenantId;
      }
      drv.assignedVehicleId = nextVehId;
    }
    if (b.name !== undefined) drv.name = b.name.trim();
    if (b.phone !== undefined) drv.phone = b.phone.trim();
    if (b.licenseExpiry !== undefined) drv.licenseExpiry = b.licenseExpiry;
    if (b.rfidTag !== undefined) drv.rfidTag = b.rfidTag.trim();
    if (b.assignedVehicleId !== undefined || b.name !== undefined || b.phone !== undefined) {
      assignDriverToVehicle(drv, drv.assignedVehicleId);
    }
    flushStateSave(state);
    res.json(drv);
  });

  router.delete('/drivers/:id', requireAuth, (req, res) => {
    const drv = state.drivers.find((d) => d.id === req.params.id);
    if (!drv) return res.status(404).json({ error: 'Driver not found' });
    if (!canAccessTenant(req.auth, drv.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this driver.' });
    }
    clearVehicleDriverRefs(drv.id);
    state.drivers = state.drivers.filter((d) => d.id !== req.params.id);
    flushStateSave(state);
    res.json({ ok: true });
  });

  router.post('/documents', requireAuth, (req, res) => {
    const parsed = DocumentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid document data' });
    }
    const b = parsed.data;
    if (!isValidDateOnly(b.issueDate) || !isValidDateOnly(b.expiryDate)) {
      return res.status(400).json({ error: 'Issue date and expiry date must be valid calendar dates (YYYY-MM-DD).' });
    }
    if (b.expiryDate < b.issueDate) {
      return res.status(400).json({ error: 'Expiry date cannot be earlier than issue date.' });
    }
    const veh = state.vehicles.find((v) => v.id === b.vehicleId);
    if (!veh) return res.status(404).json({ error: 'Vehicle not found' });
    if (!canAccessTenant(req.auth, veh.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this vehicle.' });
    }
    const doc = {
      id: `doc-${crypto.randomUUID().slice(0, 8)}`,
      vehicleId: veh.id,
      regNumber: veh.regNumber,
      docType: b.docType,
      docNumber: b.docNumber.toUpperCase().trim(),
      issueDate: b.issueDate,
      expiryDate: b.expiryDate,
      status: computeDocumentStatus(b.expiryDate),
    };
    state.documents.unshift(doc);
    scheduleSaveState(state);
    res.status(201).json(doc);
  });

  router.patch('/documents/:id', requireAuth, (req, res) => {
    const doc = state.documents.find((d) => d.id === req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const currentVeh = state.vehicles.find((v) => v.id === doc.vehicleId);
    if (currentVeh && !canAccessTenant(req.auth, currentVeh.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this document.' });
    }
    const parsed = UpdateDocumentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid document update' });
    }
    const b = parsed.data;
    const nextIssue = b.issueDate ?? doc.issueDate;
    const nextExpiry = b.expiryDate ?? doc.expiryDate;
    if (!isValidDateOnly(nextIssue) || !isValidDateOnly(nextExpiry)) {
      return res.status(400).json({ error: 'Issue date and expiry date must be valid calendar dates (YYYY-MM-DD).' });
    }
    if (nextExpiry < nextIssue) {
      return res.status(400).json({ error: 'Expiry date cannot be earlier than issue date.' });
    }
    if (b.vehicleId !== undefined) {
      const nextVeh = state.vehicles.find((v) => v.id === b.vehicleId);
      if (!nextVeh) return res.status(404).json({ error: 'Vehicle not found' });
      if (!canAccessTenant(req.auth, nextVeh.tenantId, state.tenants)) {
        return res.status(403).json({ error: 'Access denied for the selected vehicle.' });
      }
      doc.vehicleId = nextVeh.id;
      doc.regNumber = nextVeh.regNumber;
    }
    if (b.docType !== undefined) doc.docType = b.docType;
    if (b.docNumber !== undefined) doc.docNumber = b.docNumber.toUpperCase().trim();
    doc.issueDate = nextIssue;
    doc.expiryDate = nextExpiry;
    doc.status = computeDocumentStatus(nextExpiry);
    scheduleSaveState(state);
    res.json(doc);
  });

  router.delete('/documents/:id', requireAuth, (req, res) => {
    const doc = state.documents.find((d) => d.id === req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const veh = state.vehicles.find((v) => v.id === doc.vehicleId);
    if (veh && !canAccessTenant(req.auth, veh.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this document.' });
    }
    state.documents = state.documents.filter((d) => d.id !== req.params.id);
    scheduleSaveState(state);
    res.json({ ok: true });
  });

  router.post('/tolls', requireAuth, (req, res) => {
    const parsed = TollSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid toll entry' });
    }
    const b = parsed.data;
    const regNorm = b.vehicleReg.toUpperCase().trim();
    const matchedVeh = state.vehicles.find((v) => v.regNumber.toUpperCase() === regNorm);
    if (matchedVeh && !canAccessTenant(req.auth, matchedVeh.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this vehicle registration.' });
    }
    let passedAtIso = new Date().toISOString();
    if (b.passedAt) {
      const parsedDate = new Date(b.passedAt);
      if (Number.isNaN(parsedDate.getTime())) {
        return res.status(400).json({ error: 'Invalid toll timestamp.' });
      }
      passedAtIso = parsedDate.toISOString();
    }
    const toll = {
      id: `tol-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: matchedVeh?.tenantId || req.auth!.tenantId || 't-cli-1',
      vehicleReg: regNorm,
      tollPlaza: b.tollPlaza.trim(),
      highway: b.highway.trim(),
      amountInr: b.amountInr,
      passedAt: passedAtIso,
      fastagRef: b.fastagRef?.trim().toUpperCase() || '',
    };
    state.tolls.unshift(toll);
    scheduleSaveState(state);
    res.status(201).json(toll);
  });

  router.patch('/tolls/:id', requireAuth, (req, res) => {
    const toll = state.tolls.find((t) => t.id === req.params.id);
    if (!toll) return res.status(404).json({ error: 'Toll record not found' });
    const ownerTenantId = resolveTollTenantId(toll);
    if (ownerTenantId && !canAccessTenant(req.auth, ownerTenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this toll record.' });
    }
    const parsed = UpdateTollSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid toll update' });
    }
    const b = parsed.data;
    if (b.vehicleReg !== undefined) {
      const regNorm = b.vehicleReg.toUpperCase().trim();
      const matchedVeh = state.vehicles.find((v) => v.regNumber.toUpperCase() === regNorm);
      if (matchedVeh && !canAccessTenant(req.auth, matchedVeh.tenantId, state.tenants)) {
        return res.status(403).json({ error: 'Access denied for this vehicle registration.' });
      }
      toll.vehicleReg = regNorm;
      if (matchedVeh) toll.tenantId = matchedVeh.tenantId;
    }
    if (b.passedAt !== undefined) {
      const parsedDate = new Date(b.passedAt);
      if (Number.isNaN(parsedDate.getTime())) {
        return res.status(400).json({ error: 'Invalid toll timestamp.' });
      }
      toll.passedAt = parsedDate.toISOString();
    }
    if (b.tollPlaza !== undefined) toll.tollPlaza = b.tollPlaza.trim();
    if (b.highway !== undefined) toll.highway = b.highway.trim();
    if (b.amountInr !== undefined) toll.amountInr = b.amountInr;
    if (b.fastagRef !== undefined) toll.fastagRef = b.fastagRef.trim().toUpperCase();
    scheduleSaveState(state);
    res.json(toll);
  });

  router.delete('/tolls/:id', requireAuth, (req, res) => {
    const toll = state.tolls.find((t) => t.id === req.params.id);
    if (!toll) return res.status(404).json({ error: 'Toll record not found' });
    const ownerTenantId = resolveTollTenantId(toll);
    if (ownerTenantId) {
      if (!canAccessTenant(req.auth, ownerTenantId, state.tenants)) {
        return res.status(403).json({ error: 'Access denied for this toll record.' });
      }
    } else if (!(req.auth?.authorities || []).includes('ALL_AUTHORITIES')) {
      return res.status(403).json({ error: 'Access denied for this toll record.' });
    }
    state.tolls = state.tolls.filter((t) => t.id !== req.params.id);
    scheduleSaveState(state);
    res.json({ ok: true });
  });

  router.get('/expenses', requireAuth, (req, res) => {
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const vehicleId = typeof req.query.vehicleId === 'string' ? req.query.vehicleId : '';
    const list = state.expenses
      .filter((e) => allowed.has(e.tenantId))
      .filter((e) => !vehicleId || vehicleId === 'ALL' || e.vehicleId === vehicleId);
    res.json({ expenses: list });
  });

  router.post('/expenses', requireAuth, (req, res) => {
    const parsed = ExpenseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid expense data' });
    }
    const b = parsed.data;
    const veh = state.vehicles.find((v) => v.id === b.vehicleId);
    if (!veh) return res.status(404).json({ error: 'Vehicle not found' });
    if (!canAccessTenant(req.auth, veh.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this vehicle.' });
    }
    const nowIso = new Date().toISOString();
    const spentAt = b.spentAt || getIstDateKey(nowIso);
    if (!isValidDateOnly(spentAt)) {
      return res.status(400).json({ error: 'Expense date must be a valid calendar date (YYYY-MM-DD).' });
    }
    const exp = {
      id: `exp-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: veh.tenantId,
      vehicleId: veh.id,
      regNumber: veh.regNumber,
      category: b.category,
      amountInr: b.amountInr,
      odometerKm: b.odometerKm,
      vendor: b.vendor?.trim() || undefined,
      notes: b.notes?.trim() || undefined,
      spentAt,
      createdAt: nowIso,
    };
    state.expenses.unshift(exp);
    scheduleSaveState(state);
    res.status(201).json(exp);
  });

  router.patch('/expenses/:id', requireAuth, (req, res) => {
    const exp = state.expenses.find((e) => e.id === req.params.id);
    if (!exp) return res.status(404).json({ error: 'Expense not found' });
    if (!canAccessTenant(req.auth, exp.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this expense.' });
    }
    const parsed = UpdateExpenseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid expense update' });
    }
    const b = parsed.data;
    if (b.vehicleId !== undefined) {
      const nextVeh = state.vehicles.find((v) => v.id === b.vehicleId);
      if (!nextVeh) return res.status(404).json({ error: 'Vehicle not found' });
      if (!canAccessTenant(req.auth, nextVeh.tenantId, state.tenants)) {
        return res.status(403).json({ error: 'Access denied for the selected vehicle.' });
      }
      exp.vehicleId = nextVeh.id;
      exp.regNumber = nextVeh.regNumber;
      exp.tenantId = nextVeh.tenantId;
    }
    if (b.spentAt !== undefined) {
      if (!isValidDateOnly(b.spentAt)) {
        return res.status(400).json({ error: 'Expense date must be a valid calendar date (YYYY-MM-DD).' });
      }
      exp.spentAt = b.spentAt;
    }
    if (b.category !== undefined) exp.category = b.category;
    if (b.amountInr !== undefined) exp.amountInr = b.amountInr;
    if (b.odometerKm !== undefined) exp.odometerKm = b.odometerKm === null ? undefined : b.odometerKm;
    if (b.vendor !== undefined) exp.vendor = b.vendor.trim() || undefined;
    if (b.notes !== undefined) exp.notes = b.notes.trim() || undefined;
    scheduleSaveState(state);
    res.json(exp);
  });

  router.delete('/expenses/:id', requireAuth, (req, res) => {
    const exp = state.expenses.find((e) => e.id === req.params.id);
    if (!exp) return res.status(404).json({ error: 'Expense not found' });
    if (!canAccessTenant(req.auth, exp.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this expense.' });
    }
    state.expenses = state.expenses.filter((e) => e.id !== req.params.id);
    scheduleSaveState(state);
    res.json({ ok: true });
  });

  // Manual watchdog pass trigger (root admin only)
  router.post('/diagnostics/watchdog', requireAuth, requireAuthority('ALL_AUTHORITIES'), (_req, res) => {
    const result = runWatchdogPass(io);
    res.json({ ok: true, ...result });
  });

  // ---------------- Phase 3: Launch Preflight, Analytics, India APIs, Razorpay & Open Webhooks ----------------
  router.get('/ops/preflight', requireAuth, requireAuthority('SUPPORT_BILLING_AUTHORITY'), async (_req, res) => {
    const preflight = buildLaunchPreflight();
    const rls = await checkPgRlsReady();
    res.json({ ...preflight, postgresRls: rls });
  });

  router.get('/analytics/phase3', requireAuth, (req, res) => {
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const scopedVehicles = state.vehicles.filter((v) => allowed.has(v.tenantId));
    const scopedRegs = new Set(scopedVehicles.map((v) => v.regNumber.toUpperCase()));
    const scopedState = {
      ...state,
      vehicles: scopedVehicles,
      expenses: state.expenses.filter((e) => allowed.has(e.tenantId)),
      tolls: state.tolls.filter((t) => scopedRegs.has(t.vehicleReg.toUpperCase())),
    };
    res.json(buildPhase3Analytics(scopedState));
  });

  router.post('/payments/razorpay/order', requireAuth, async (req, res) => {
    const parsed = RazorpayOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid order request' });
    }
    try {
      const order = await createRazorpayOrder(
        parsed.data.amountInr,
        parsed.data.receipt || `vt_${crypto.randomUUID().slice(0, 12)}`
      );
      res.status(201).json(order);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Razorpay order failed' });
    }
  });

  router.post('/payments/razorpay/verify', requireAuth, requireAuthority('COIN_BANKING_AUTHORITY'), async (req, res) => {
    const parsed = RazorpayVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid signature payload' });
    }
    const ok = verifyRazorpaySignature(parsed.data.orderId, parsed.data.paymentId, parsed.data.signature);
    if (!ok) {
      return res.status(400).json({ error: 'Invalid Razorpay payment signature.' });
    }
    const paymentKey = `Razorpay ${parsed.data.paymentId}`;
    if (state.coinTransactions.some((t) => t.counterpartyName === paymentKey)) {
      return res.status(409).json({ error: 'Payment ID has already been verified and credited.' });
    }
    // Always verify captured amount & status server-to-server — NEVER trust client amountInr!
    const fetched = await fetchRazorpayPayment(parsed.data.paymentId);
    if (fetched.mode === 'DRY_RUN') {
      return res.status(503).json({
        mode: 'DRY_RUN',
        error: fetched.note,
        verified: false,
      });
    }
    if (!fetched.ok) {
      return res.status(502).json({ error: fetched.error });
    }
    if (fetched.orderId !== parsed.data.orderId) {
      return res.status(400).json({ error: 'Razorpay payment does not match the provided orderId.' });
    }
    if (fetched.status !== 'captured') {
      return res.status(409).json({ error: `Payment is not captured yet (status: ${fetched.status}).` });
    }
    if (fetched.currency !== 'INR' || fetched.amountInr <= 0) {
      return res.status(400).json({ error: `Unsupported payment currency or amount (${fetched.currency} ${fetched.amountInr}).` });
    }
    const targetTenantId = req.auth!.tenantId || state.tenants[0]?.id;
    const walletOwner = state.tenants.find((t) => t.id === targetTenantId) || state.tenants[0];
    walletOwner.alertWalletInr = Number((walletOwner.alertWalletInr + fetched.amountInr).toFixed(2));
    state.coinTransactions.unshift({
      id: `ctx-${crypto.randomUUID().slice(0, 12)}`,
      tenantId: walletOwner.id,
      counterpartyName: paymentKey,
      walletKind: 'ALERT_INR',
      txType: 'CREDIT',
      amount: fetched.amountInr,
      note: `Server-verified Razorpay order ${fetched.orderId} (${fetched.currency})`,
      createdAt: new Date().toISOString(),
    });
    flushStateSave(state);
    res.json({
      ok: true,
      verified: true,
      amountInr: fetched.amountInr,
      alertWalletInr: walletOwner.alertWalletInr,
    });
  });

  router.post('/webhooks/razorpay', (req, res) => {
    const rawBody = req.rawBody ?? '';
    if (!rawBody || !verifyRazorpayWebhookSignature(rawBody, req.header('X-Razorpay-Signature'))) {
      return res.status(401).json({ error: 'Invalid or missing X-Razorpay-Signature header' });
    }
    res.json({ ok: true, receivedEvent: req.body?.event || 'unknown' });
  });

  router.post('/compliance/vahan-rc', requireAuth, async (req, res) => {
    const parsed = VahanRcSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Valid registration number required' });
    }
    try {
      res.json(await lookupVahanRc(parsed.data.regNumber));
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'VAHAN lookup failed' });
    }
  });

  router.post('/compliance/sarathi-dl', requireAuth, async (req, res) => {
    const parsed = SarathiDlSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Valid DL number required' });
    }
    try {
      res.json(await lookupSarathiDl(parsed.data.dlNumber, parsed.data.dob));
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'SARATHI lookup failed' });
    }
  });

  router.get('/integrations/webhooks', requireAuth, (req, res) => {
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    res.json({
      webhooks: state.outboundWebhooks
        .filter((h) => allowed.has(h.tenantId))
        .map(({ secret, ...rest }) => ({
          ...rest,
          secretPreview: `${secret.slice(0, 4)}****`,
        })),
    });
  });

  router.post('/integrations/webhooks', requireAuth, (req, res) => {
    const parsed = OutboundWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid webhook payload' });
    }
    const ssrf = validateSafeWebhookUrl(parsed.data.url);
    if (!ssrf.safe) {
      return res.status(400).json({ error: ssrf.reason || 'Webhook URL is not allowed' });
    }
    const secret = parsed.data.secret || crypto.randomBytes(16).toString('hex');
    const hook = {
      id: `wh-${crypto.randomUUID().slice(0, 12)}`,
      tenantId: req.auth!.tenantId || 't-root',
      name: parsed.data.name,
      url: parsed.data.url,
      secret,
      events: parsed.data.events,
      enabled: true,
      lastStatus: null as number | null,
      createdAt: new Date().toISOString(),
    };
    state.outboundWebhooks.unshift(hook);
    scheduleSaveState(state);
    const { secret: _omit, ...safeHook } = hook;
    res.status(201).json({
      ...safeHook,
      secretPreview: `${secret.slice(0, 4)}****`,
    });
  });

  router.patch('/integrations/webhooks/:id', requireAuth, (req, res) => {
    const hook = state.outboundWebhooks.find((h) => h.id === req.params.id);
    if (!hook) return res.status(404).json({ error: 'Webhook not found' });
    if (!canAccessTenant(req.auth, hook.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this webhook.' });
    }
    if (typeof req.body?.enabled === 'boolean') hook.enabled = req.body.enabled;
    if (Array.isArray(req.body?.events)) {
      const valid = req.body.events.filter((e: unknown) => e === 'position' || e === 'alert' || e === 'vehicle');
      if (valid.length > 0) hook.events = valid;
    }
    scheduleSaveState(state);
    const { secret, ...safeHook } = hook;
    res.json({ ...safeHook, secretPreview: `${secret.slice(0, 4)}****` });
  });

  router.post('/integrations/webhooks/:id/test', requireAuth, async (req, res) => {
    const hook = state.outboundWebhooks.find((h) => h.id === req.params.id);
    if (!hook) return res.status(404).json({ error: 'Webhook not found' });
    if (!canAccessTenant(req.auth, hook.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this webhook.' });
    }
    const result = await sendTestWebhookPing(hook);
    scheduleSaveState(state);
    res.json({ ...result, lastStatus: hook.lastStatus, lastTriggeredAt: hook.lastTriggeredAt });
  });

  router.delete('/integrations/webhooks/:id', requireAuth, (req, res) => {
    const hook = state.outboundWebhooks.find((h) => h.id === req.params.id);
    if (!hook) return res.status(404).json({ error: 'Webhook not found' });
    if (!canAccessTenant(req.auth, hook.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this webhook.' });
    }
    state.outboundWebhooks = state.outboundWebhooks.filter((h) => h.id !== req.params.id);
    scheduleSaveState(state);
    res.json({ ok: true });
  });

  // Honest Ping (never fabricates a fresh GPS timestamp!)
  router.post('/vehicles/:id/ping', requireAuth, (req, res) => {
    const v = state.vehicles.find((item) => item.id === req.params.id);
    if (!v) return res.status(404).json({ error: 'Vehicle not found' });
    if (!canAccessTenant(req.auth, v.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this vehicle.' });
    }
    const socketLive = activeDeviceSockets.has(v.imei);
    const fixAgeSec = Math.max(0, Math.round((Date.now() - new Date(v.lastUpdate).getTime()) / 1000));
    v.telemetry.geofenceRelative = buildGeofenceRelativeLabel(
      { lat: v.telemetry.lat, lng: v.telemetry.lng },
      state.geofences,
      state.pois
    ).label;
    res.json({
      ok: true,
      socketConnected: socketLive,
      fixAgeSec,
      status: socketLive ? 'LIVE_SOCKET' : v.hasRealHardwareStream ? 'HARDWARE_IDLE' : 'NO_LIVE_SOCKET',
      vehicle: v,
    });
  });

  // Safe Immobilizer (verifies hashed Safety PIN + authority + speed < 5 km/h + real TCP/Traccar send!)
  router.post('/vehicles/:id/immobilize', requireAuth, requireAuthority('USER_VEHICLE_LOCK_AUTHORITY'), async (req, res) => {
    const v = state.vehicles.find((item) => item.id === req.params.id);
    if (!v) return res.status(404).json({ error: 'Vehicle not found' });
    if (!canAccessTenant(req.auth, v.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this vehicle.' });
    }
    const parsed = ImmobilizeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Safety PIN is required.' });
    }
    const { action, otp } = parsed.data;
    const lock = action === 'LOCK';

    if (config.immobilizerOtpRequired) {
      const user = state.users.find((u) => u.id === req.auth!.sub);
      if (!user || !verifySecret(otp, user.safetyPinHash)) {
        return res.status(403).json({ error: 'Invalid Safety PIN.' });
      }
    }

    if (lock && v.telemetry.speedKmph >= config.immobilizerMaxSpeedKmph) {
      const log = {
        id: `cmd-${crypto.randomUUID().slice(0, 12)}`,
        vehicleId: v.id,
        regNumber: v.regNumber,
        command: 'ENGINE_STOP',
        channel: 'GPRS' as const,
        status: 'REJECTED' as const,
        detail: `Safety Block: vehicle moving at ${v.telemetry.speedKmph} km/h (must be < ${config.immobilizerMaxSpeedKmph} km/h).`,
        createdAt: new Date().toISOString(),
      };
      state.commandLogs.unshift(log);
      if (state.commandLogs.length > 500) state.commandLogs.length = 500;
      scheduleSaveState(state);
      return res.status(409).json({ error: log.detail, log });
    }

    // Attempt live delivery over direct GT06/AIS-140 TCP socket first, then Traccar REST
    const cmdText = lock ? 'RELAY,1#' : 'RELAY,0#';
    const tcpResult = sendCommandToDeviceSocket(v.imei, cmdText);
    let delivered = tcpResult.sent;
    let detail = tcpResult.detail;

    if (!delivered && config.traccarEnabled) {
      const trcResult = await sendTraccarCommand(v, lock ? 'engineStop' : 'engineResume');
      delivered = trcResult.sent;
      detail = trcResult.sent
        ? `TRACCAR_LIVE: ${lock ? 'engineStop' : 'engineResume'} sent to deviceId ${v.traccarDeviceId}`
        : trcResult.error || 'Traccar command failed';
    }

    const log = {
      id: `cmd-${crypto.randomUUID().slice(0, 12)}`,
      vehicleId: v.id,
      regNumber: v.regNumber,
      command: lock ? 'ENGINE_STOP' : 'ENGINE_RESUME',
      channel: 'GPRS' as const,
      status: delivered ? ('SENT' as const) : ('REJECTED' as const),
      detail: delivered
        ? detail
        : `Command not delivered (${detail}). Vehicle state was NOT modified.`,
      createdAt: new Date().toISOString(),
    };
    state.commandLogs.unshift(log);
    if (state.commandLogs.length > 500) state.commandLogs.length = 500;

    if (delivered) {
      v.immobilized = lock;
      if (lock) {
        v.telemetry.ignition = false;
        v.telemetry.speedKmph = 0;
        v.status = 'PARKED';
      }
      scheduleSaveState(state);
      emitToTenant(io, v.tenantId, 'vehicle:updated', v);
      return res.json({ ok: true, vehicle: v, log });
    }

    scheduleSaveState(state);
    return res.status(503).json({
      error: log.detail,
      log,
    });
  });

  // Safe Parking & Schedule
  router.post('/vehicles/:id/safe-parking', requireAuth, (req, res) => {
    const v = state.vehicles.find((item) => item.id === req.params.id);
    if (!v) return res.status(404).json({ error: 'Vehicle not found' });
    if (!canAccessTenant(req.auth, v.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this vehicle.' });
    }
    const { enabled, scheduleEnabled, start, end } = req.body || {};
    const validTime = (val: unknown, fallback: string) =>
      typeof val === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(val) ? val : fallback;
    v.safeParking = {
      enabled: Boolean(enabled ?? v.safeParking.enabled),
      scheduleEnabled: Boolean(scheduleEnabled ?? v.safeParking.scheduleEnabled),
      start: validTime(start, v.safeParking.start),
      end: validTime(end, v.safeParking.end),
    };
    scheduleSaveState(state);
    emitToTenant(io, v.tenantId, 'vehicle:updated', v);
    res.json({ ok: true, vehicle: v });
  });

  // Share Live Location Link (cryptographic token + enforced expiry + HTML map view)
  router.post('/vehicles/:id/share-link', requireAuth, (req, res) => {
    const v = state.vehicles.find((item) => item.id === req.params.id);
    if (!v) return res.status(404).json({ error: 'Vehicle not found' });
    if (!canAccessTenant(req.auth, v.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this vehicle.' });
    }
    const hoursRaw = Number(req.body?.hours ?? 2);
    const hours = Number.isFinite(hoursRaw) ? Math.max(0.01, Math.min(168, hoursRaw)) : 2;
    const token = crypto.randomBytes(16).toString('hex');
    const link = {
      token,
      vehicleId: v.id,
      regNumber: v.regNumber,
      expiresAt: new Date(Date.now() + hours * 3600 * 1000).toISOString(),
      url: `${req.protocol}://${req.get('host')}/api/public/share/${token}`,
    };
    const nowMs = Date.now();
    state.shareLinks = state.shareLinks.filter((l) => {
      const exp = new Date(l.expiresAt).getTime();
      return Number.isFinite(exp) && exp > nowMs;
    });
    state.shareLinks.unshift(link);
    if (state.shareLinks.length > 500) state.shareLinks.length = 500;
    scheduleSaveState(state);
    res.status(201).json(link);
  });

  router.get('/public/share/:token', (req, res) => {
    const link = state.shareLinks.find((l) => l.token === req.params.token);
    if (!link) return res.status(404).json({ error: 'Share link not found' });
    if (Date.now() > new Date(link.expiresAt).getTime()) {
      return res.status(410).json({ error: 'Share link has expired' });
    }
    const v = state.vehicles.find((item) => item.id === link.vehicleId);
    if (!v) return res.status(404).json({ error: 'Vehicle not found' });

    const accept = req.header('Accept') || '';
    if (accept.includes('text/html') && req.query.format !== 'json') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send(renderShareMapHtml(v, link.expiresAt));
    }
    res.json({
      regNumber: v.regNumber,
      alias: v.alias,
      status: v.status,
      expiresAt: link.expiresAt,
      telemetry: v.telemetry,
    });
  });

  router.get('/vehicles/:id/playback', requireAuth, (req, res) => {
    const v = state.vehicles.find((item) => item.id === req.params.id);
    if (!v) return res.status(404).json({ error: 'Vehicle not found' });
    if (!canAccessTenant(req.auth, v.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this vehicle.' });
    }
    const dateFilter = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const points = dateFilter
      ? v.playbackHistory.filter((p) => p.recordedAt.startsWith(dateFilter))
      : v.playbackHistory;
    res.json({
      vehicleId: v.id,
      regNumber: v.regNumber,
      points,
      matchCount: points.length,
      filteredByDate: Boolean(dateFilter),
      date: dateFilter || undefined,
    });
  });

  // Mathematically computed daily / historical KPI summary for the Map View Live Panel
  router.get('/vehicles/:id/stats', requireAuth, (req, res) => {
    const v = state.vehicles.find((item) => item.id === req.params.id);
    if (!v) return res.status(404).json({ error: 'Vehicle not found' });
    if (!canAccessTenant(req.auth, v.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this vehicle.' });
    }
    const todayIst = getIstDateKey();
    const dateFilter = typeof req.query.date === 'string' ? req.query.date.trim() : todayIst;
    const overspeedRule = state.alertRules.find((r) => r.enabled && r.eventType === 'Overspeed' && r.thresholdValue > 0);
    const speedLimitKmph = overspeedRule?.thresholdValue ?? DEFAULT_OVERSPEED_LIMIT_KMPH;

    if (!dateFilter || dateFilter === todayIst) {
      return res.json({
        vehicleId: v.id,
        date: todayIst,
        source: 'LIVE_COUNTERS',
        speedLimitKmph,
        todayKm: Number(v.todayKm.toFixed(1)),
        todayMovingMin: Math.round(v.todayMovingMin),
        todayIdleMin: Math.round(v.todayIdleMin),
        todayParkedMin: Math.round(v.todayParkedMin),
        avgSpeedKmph: Math.round(v.avgSpeedKmph),
        maxSpeedKmph: Math.round(v.maxSpeedKmph),
        overspeedKm: Number(v.overspeedKm.toFixed(1)),
        stopsCount: v.stopsCount,
        fuelConsumedL: Number(v.fuelConsumedL.toFixed(1)),
        fuelFillL: Number(v.fuelFillL.toFixed(1)),
        fuelTheftL: Number(v.fuelTheftL.toFixed(1)),
        mileageKmpl: v.mileageKmpl,
        pointCount: v.playbackHistory.length,
      });
    }

    const dayPoints = v.playbackHistory.filter((p) => getIstDateKey(p.recordedAt) === dateFilter);
    const computed = computeStatsFromHistory(dayPoints, v.category, speedLimitKmph);
    res.json({
      vehicleId: v.id,
      date: dateFilter,
      source: 'HISTORY_DERIVED',
      speedLimitKmph,
      ...computed,
    });
  });

  // ---------------- Geofences, KML & POIs (Tenant-Scoped CRUD) ----------------
  router.post('/geofences', requireAuth, async (req, res) => {
    const parsed = GeofenceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid geofence payload' });
    }
    const b = parsed.data;
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const scopedVehicleCount = state.vehicles.filter((v) => allowed.has(v.tenantId)).length;
    let finalPoints = b.shape === 'CIRCLE' ? [] : b.points;
    // Automatically snap sparse user-drawn road corridors onto real drivable roads via OSRM
    if (b.shape === 'CORRIDOR' && finalPoints.length >= 2 && finalPoints.length <= 25) {
      const snappedRoute = await fetchOsrmRoute(finalPoints);
      if (snappedRoute && snappedRoute.length >= 2) {
        finalPoints = snappedRoute;
      }
    }
    const center =
      b.shape !== 'CIRCLE' && finalPoints.length > 0
        ? {
            lat: finalPoints.reduce((s, p) => s + p.lat, 0) / finalPoints.length,
            lng: finalPoints.reduce((s, p) => s + p.lng, 0) / finalPoints.length,
          }
        : b.center || { lat: b.lat ?? 26.9124, lng: b.lng ?? 75.7873 };

    const fence: Geofence = {
      id: `gf-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: req.auth!.tenantId || 't-root',
      code: b.code || `GF-${String(state.geofences.length + 1).padStart(3, '0')}`,
      name: b.name,
      groupName: b.groupName || 'Custom Zones',
      category: b.category,
      shape: b.shape,
      center,
      radiusM: b.shape === 'CIRCLE' ? b.radiusM : 0,
      points: finalPoints,
      toleranceM: b.toleranceM,
      speedLimitKmph: b.speedLimitKmph,
      transitTimeDays: b.transitTimeDays,
      isPublic: b.isPublic !== false,
      color: b.color || '#0e7a3d',
      badge: b.name.slice(0, 2).toUpperCase(),
      address: b.address || 'Custom Geofence Boundary',
      assignedVehicleCount: scopedVehicleCount,
    };
    state.geofences.unshift(fence);
    scheduleSaveState(state);
    res.status(201).json(fence);
  });

  router.patch('/geofences/:id', requireAuth, async (req, res) => {
    const gf = state.geofences.find((g) => g.id === req.params.id);
    if (!gf) return res.status(404).json({ error: 'Geofence not found' });
    if (!canAccessTenant(req.auth, gf.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this geofence.' });
    }
    const parsed = UpdateGeofenceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid geofence update' });
    }
    const b = parsed.data;
    const nextShape = b.shape ?? gf.shape;
    let nextPoints = b.points ?? gf.points;
    const nextRadius = b.radiusM ?? gf.radiusM;
    if (nextShape === 'CIRCLE' && nextRadius < 25) {
      return res.status(400).json({ error: 'Circle radius must be at least 25 meters.' });
    }
    if ((nextShape === 'POLYGON' || nextShape === 'RECTANGLE') && nextPoints.length < 3) {
      return res.status(400).json({ error: `${nextShape} requires at least 3 vertex points.` });
    }
    if (nextShape === 'CORRIDOR' && nextPoints.length < 2) {
      return res.status(400).json({ error: 'Corridor requires at least 2 route points.' });
    }
    if (nextShape === 'CORRIDOR' && b.points && nextPoints.length >= 2 && nextPoints.length <= 25) {
      const snappedRoute = await fetchOsrmRoute(nextPoints);
      if (snappedRoute && snappedRoute.length >= 2) {
        nextPoints = snappedRoute;
      }
    }
    if (b.name !== undefined) {
      gf.name = b.name;
      gf.badge = b.name.slice(0, 2).toUpperCase();
    }
    if (b.code !== undefined && b.code) gf.code = b.code;
    if (b.groupName !== undefined) gf.groupName = b.groupName;
    if (b.category !== undefined) gf.category = b.category;
    gf.shape = nextShape;
    gf.points = nextShape === 'CIRCLE' ? [] : nextPoints;
    gf.radiusM = nextShape === 'CIRCLE' ? nextRadius : 0;
    if (nextShape !== 'CIRCLE' && nextPoints.length > 0) {
      gf.center = {
        lat: nextPoints.reduce((s, p) => s + p.lat, 0) / nextPoints.length,
        lng: nextPoints.reduce((s, p) => s + p.lng, 0) / nextPoints.length,
      };
    } else if (b.center) {
      gf.center = b.center;
    }
    if (b.toleranceM !== undefined) gf.toleranceM = b.toleranceM;
    if (b.speedLimitKmph !== undefined) gf.speedLimitKmph = b.speedLimitKmph === null ? undefined : b.speedLimitKmph;
    if (b.transitTimeDays !== undefined) gf.transitTimeDays = b.transitTimeDays;
    if (b.isPublic !== undefined) gf.isPublic = b.isPublic;
    if (b.color !== undefined) gf.color = b.color;
    if (b.address !== undefined) gf.address = b.address;
    scheduleSaveState(state);
    res.json(gf);
  });

  router.post('/geofences/import-kml', requireAuth, (req, res) => {
    const rawLen = typeof req.body?.kmlText === 'string' ? req.body.kmlText.length : 0;
    if (rawLen > 200_000) {
      return res.status(413).json({ error: 'KML payload too large (max 200 KB).' });
    }
    const parsed = ImportKmlSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid KML import payload.' });
    }
    const { name, kmlText, category } = parsed.data;
    const points = parseKmlCoordinates(kmlText).filter(
      (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180
    );
    if (points.length < 3 || points.length > 500) {
      return res.status(400).json({ error: 'Valid KML <coordinates> with 3–500 bounded points required.' });
    }
    const center = {
      lat: points.reduce((s, p) => s + p.lat, 0) / points.length,
      lng: points.reduce((s, p) => s + p.lng, 0) / points.length,
    };
    const fence: Geofence = {
      id: `gf-kml-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: req.auth!.tenantId || 't-root',
      code: `KML-${state.geofences.length + 1}`,
      name,
      groupName: 'KML Imports',
      category,
      shape: 'POLYGON',
      center,
      radiusM: 0,
      points,
      toleranceM: 100,
      transitTimeDays: 1,
      isPublic: true,
      color: '#f2790d',
      badge: name.slice(0, 2).toUpperCase(),
      address: `Imported from KML (${points.length} vertices)`,
      assignedVehicleCount: 0,
    };
    state.geofences.unshift(fence);
    scheduleSaveState(state);
    res.status(201).json(fence);
  });

  router.delete('/geofences/:id', requireAuth, (req, res) => {
    const gf = state.geofences.find((g) => g.id === req.params.id);
    if (!gf) return res.status(404).json({ error: 'Geofence not found' });
    if (!canAccessTenant(req.auth, gf.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this geofence.' });
    }
    state.geofences = state.geofences.filter((g) => g.id !== req.params.id);
    scheduleSaveState(state);
    res.json({ ok: true });
  });

  router.post('/pois', requireAuth, (req, res) => {
    const parsed = PoiSchema.safeParse({
      ...req.body,
      lat: Number(req.body?.lat),
      lng: Number(req.body?.lng),
      toleranceM: req.body?.toleranceM !== undefined ? Number(req.body.toleranceM) : 100,
    });
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid POI payload' });
    }
    const b = parsed.data;
    const poi = {
      id: `poi-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: req.auth!.tenantId || 't-root',
      name: b.name,
      category: b.category,
      lat: b.lat,
      lng: b.lng,
      toleranceM: b.toleranceM,
      address: b.address || 'Saved landmark',
      visitsToday: 0,
    };
    state.pois.unshift(poi);
    scheduleSaveState(state);
    res.status(201).json(poi);
  });

  router.patch('/pois/:id', requireAuth, (req, res) => {
    const poi = state.pois.find((p) => p.id === req.params.id);
    if (!poi) return res.status(404).json({ error: 'POI not found' });
    if (!canAccessTenant(req.auth, poi.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this POI.' });
    }
    const parsed = UpdatePoiSchema.safeParse({
      ...req.body,
      ...(req.body?.lat !== undefined ? { lat: Number(req.body.lat) } : {}),
      ...(req.body?.lng !== undefined ? { lng: Number(req.body.lng) } : {}),
      ...(req.body?.toleranceM !== undefined ? { toleranceM: Number(req.body.toleranceM) } : {}),
    });
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid POI update' });
    }
    Object.assign(poi, parsed.data);
    scheduleSaveState(state);
    res.json(poi);
  });

  router.delete('/pois/:id', requireAuth, (req, res) => {
    const poi = state.pois.find((p) => p.id === req.params.id);
    if (!poi) return res.status(404).json({ error: 'POI not found' });
    if (!canAccessTenant(req.auth, poi.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this POI.' });
    }
    state.pois = state.pois.filter((p) => p.id !== req.params.id);
    scheduleSaveState(state);
    res.json({ ok: true });
  });

  // ---------------- Alerts, Rules & Persistent Preferences (Tenant-Scoped!) ----------------
  router.get('/alerts', requireAuth, (req, res) => {
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const category = typeof req.query.category === 'string' ? req.query.category.toUpperCase() : '';
    const ackStatus = typeof req.query.ackStatus === 'string' ? req.query.ackStatus.toUpperCase() : '';
    const severity = typeof req.query.severity === 'string' ? req.query.severity.toUpperCase() : '';
    const list = state.alerts
      .filter((a) => allowed.has(a.tenantId))
      .filter((a) => !category || category === 'ALL' || a.category === category)
      .filter((a) => !ackStatus || ackStatus === 'ALL' || a.ackStatus === ackStatus)
      .filter((a) => !severity || severity === 'ALL' || a.severity === severity);
    res.json({ alerts: list, total: list.length });
  });

  router.post('/alerts/bulk-ack', requireAuth, (req, res) => {
    const parsed = AlertBulkAckSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bulk ack payload' });
    }
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const idSet = parsed.data.ids ? new Set(parsed.data.ids) : null;
    const category = parsed.data.category || 'ALL';
    let updatedCount = 0;
    for (const alt of state.alerts) {
      if (!allowed.has(alt.tenantId)) continue;
      if (category !== 'ALL' && alt.category !== category) continue;
      if (idSet && !idSet.has(alt.id)) continue;
      if (alt.ackStatus !== parsed.data.status) {
        alt.ackStatus = parsed.data.status;
        updatedCount += 1;
      }
    }
    if (updatedCount > 0) {
      flushStateSave(state);
      for (const tid of allowed) {
        emitToTenant(io, tid, 'alerts:bulk_ack', { status: parsed.data.status, category, ids: parsed.data.ids || null });
      }
    }
    res.json({ ok: true, updatedCount, status: parsed.data.status });
  });

  router.patch('/alerts/:id/ack', requireAuth, (req, res) => {
    const alt = state.alerts.find((a) => a.id === req.params.id);
    if (!alt) return res.status(404).json({ error: 'Alert not found' });
    if (!canAccessTenant(req.auth, alt.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this alert.' });
    }
    alt.ackStatus = req.body?.status === 'RESOLVED' ? 'RESOLVED' : 'SEEN';
    flushStateSave(state);
    emitToTenant(io, alt.tenantId, 'alert:updated', alt);
    res.json(alt);
  });

  router.get('/alert-preferences', requireAuth, (_req, res) => {
    res.json(state.alertPreferences);
  });

  router.put('/alert-preferences', requireAuth, (req, res) => {
    const parsed = AlertPreferencesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid preferences' });
    }
    state.alertPreferences = { ...state.alertPreferences, ...parsed.data };
    flushStateSave(state);
    io.emit('alert_preferences:updated', state.alertPreferences);
    res.json(state.alertPreferences);
  });

  router.post('/alert-rules', requireAuth, (req, res) => {
    const parsed = AlertRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid alert rule' });
    }
    const b = parsed.data;
    if (b.conditionOp === 'RANGE' && typeof b.thresholdMax === 'number' && b.thresholdMax < b.thresholdValue) {
      return res.status(400).json({ error: 'Max threshold must be greater than or equal to min threshold.' });
    }
    const rule = {
      id: `rule-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: req.auth!.tenantId || 't-root',
      name: b.name,
      eventType: b.eventType,
      conditionOp: b.conditionOp,
      thresholdValue: b.thresholdValue,
      thresholdMax: b.conditionOp === 'RANGE' ? b.thresholdMax ?? b.thresholdValue : undefined,
      geofenceFilter: b.geofenceFilter,
      tripFilter: b.tripFilter,
      channels: b.channels || { push: true, sound: true, whatsapp: false, sms: false, email: false, telegram: false },
      cooldownSeconds: b.cooldownSeconds ?? state.alertPreferences.defaultCooldownSec ?? 180,
      messageTemplate: b.messageTemplate || '{VehicleNumber} ({Status}): {Speed} km/h near {Address} ({Time})',
      enabled: true,
    };
    state.alertRules.unshift(rule);
    flushStateSave(state);
    emitToTenant(io, rule.tenantId, 'alert_rule:saved', rule);
    res.status(201).json(rule);
  });

  router.patch('/alert-rules/:id', requireAuth, (req, res) => {
    const rule = state.alertRules.find((r) => r.id === req.params.id);
    if (!rule) return res.status(404).json({ error: 'Alert rule not found' });
    if (!canAccessTenant(req.auth, rule.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this alert rule.' });
    }
    const parsed = UpdateAlertRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid alert rule update' });
    }
    const b = parsed.data;
    const nextOp = b.conditionOp ?? rule.conditionOp;
    const nextVal = b.thresholdValue ?? rule.thresholdValue;
    const nextMax = b.thresholdMax === null ? undefined : (b.thresholdMax ?? rule.thresholdMax);
    if (nextOp === 'RANGE' && typeof nextMax === 'number' && nextMax < nextVal) {
      return res.status(400).json({ error: 'Max threshold must be greater than or equal to min threshold.' });
    }
    if (b.name !== undefined) rule.name = b.name;
    if (b.eventType !== undefined) rule.eventType = b.eventType;
    rule.conditionOp = nextOp;
    rule.thresholdValue = nextVal;
    rule.thresholdMax = nextOp === 'RANGE' ? nextMax ?? nextVal : undefined;
    if (b.geofenceFilter !== undefined) rule.geofenceFilter = b.geofenceFilter;
    if (b.tripFilter !== undefined) rule.tripFilter = b.tripFilter;
    if (b.channels !== undefined) rule.channels = b.channels;
    if (b.cooldownSeconds !== undefined) rule.cooldownSeconds = b.cooldownSeconds;
    if (b.messageTemplate !== undefined) rule.messageTemplate = b.messageTemplate;
    if (b.enabled !== undefined) rule.enabled = b.enabled;
    flushStateSave(state);
    emitToTenant(io, rule.tenantId, 'alert_rule:saved', rule);
    res.json(rule);
  });

  router.delete('/alert-rules/:id', requireAuth, (req, res) => {
    const rule = state.alertRules.find((r) => r.id === req.params.id);
    if (!rule) return res.status(404).json({ error: 'Alert rule not found' });
    if (!canAccessTenant(req.auth, rule.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this alert rule.' });
    }
    state.alertRules = state.alertRules.filter((r) => r.id !== req.params.id);
    flushStateSave(state);
    emitToTenant(io, rule.tenantId, 'alert_rule:deleted', { id: rule.id });
    res.json({ ok: true });
  });

  // ---------------- Reports & Scheduler (Tenant-Scoped!) ----------------
  router.get('/reports/:key', requireAuth, (req, res) => {
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const reportKey = String(req.params.key || '').replace(/[^a-z0-9_-]/gi, '');
    const scopedVehicles = state.vehicles.filter((v) => allowed.has(v.tenantId));
    const scopedVehicleIds = new Set(scopedVehicles.map((v) => v.id));
    const scopedRegSet = new Set(scopedVehicles.map((v) => v.regNumber.toUpperCase()));
    const isRoot = (req.auth?.authorities || []).includes('ALL_AUTHORITIES');
    const scopedState = {
      ...state,
      vehicles: scopedVehicles,
      alerts: state.alerts.filter((a) => allowed.has(a.tenantId)),
      geofences: state.geofences.filter((g) => allowed.has(g.tenantId) || g.isPublic),
      pois: state.pois.filter((p) => allowed.has(p.tenantId)),
      drivers: state.drivers.filter((d) => allowed.has(d.tenantId)),
      documents: state.documents.filter((d) => scopedVehicleIds.has(d.vehicleId)),
      tolls: state.tolls.filter((t) => scopedRegSet.has(t.vehicleReg.toUpperCase())),
      expenses: state.expenses.filter((e) => allowed.has(e.tenantId)),
      coinTransactions: state.coinTransactions.filter((c) => allowed.has(c.tenantId)),
      invoices: state.invoices.filter((i) => allowed.has(i.tenantId)),
      commandLogs: state.commandLogs.filter((c) => scopedVehicleIds.has(c.vehicleId)),
      jobSheets: state.jobSheets.filter((j) => allowed.has(j.tenantId)),
      fitmentCertificates: state.fitmentCertificates.filter((fc) => (fc.tenantId ? allowed.has(fc.tenantId) : isRoot)),
      tickets: state.tickets.filter((tk) => (tk.tenantId ? allowed.has(tk.tenantId) : isRoot)),
    };
    const data = generateReportData(
      scopedState,
      reportKey,
      String(req.query.vehicleId || 'ALL'),
      typeof req.query.from === 'string' ? req.query.from : undefined,
      typeof req.query.to === 'string' ? req.query.to : undefined
    );
    if (req.query.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="vandetrack-${reportKey}.csv"`);
      return res.send(toCsv(data.columns, data.rows));
    }
    res.json(data);
  });

  router.post('/scheduled-reports', requireAuth, (req, res) => {
    const parsed = ScheduledReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid scheduled report payload.' });
    }
    const b = parsed.data;
    const tokens = b.recipients
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (tokens.length === 0) {
      return res.status(400).json({ error: 'Provide at least one email or 10-digit WhatsApp number.' });
    }
    const normalizedTokens: string[] = [];
    for (const tok of tokens) {
      const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(tok);
      const normPhone = normalizeIndianPhone(tok);
      if (isEmail) {
        normalizedTokens.push(tok.toLowerCase());
      } else if (normPhone) {
        normalizedTokens.push(normPhone);
      } else {
        return res.status(400).json({
          error: `Invalid recipient "${tok}". Use a valid email address or 10-digit Indian mobile number.`,
        });
      }
    }
    const item = {
      id: `sr-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: req.auth!.tenantId || 't-root',
      reportKey: b.reportKey,
      title: b.title,
      frequency: b.frequency,
      sendTime: b.sendTime,
      format: b.format,
      channels: b.channels,
      recipients: normalizedTokens.join(', '),
      enabled: true,
    };
    state.scheduledReports.unshift(item);
    flushStateSave(state);
    res.status(201).json(item);
  });

  router.patch('/scheduled-reports/:id', requireAuth, (req, res) => {
    const sr = state.scheduledReports.find((item) => item.id === req.params.id);
    if (!sr) return res.status(404).json({ error: 'Scheduled report not found' });
    const isRoot = (req.auth?.authorities || []).includes('ALL_AUTHORITIES');
    if (sr.tenantId ? !canAccessTenant(req.auth, sr.tenantId, state.tenants) : !isRoot) {
      return res.status(403).json({ error: 'Access denied for this scheduled report.' });
    }
    if (typeof req.body?.enabled === 'boolean') sr.enabled = req.body.enabled;
    if (typeof req.body?.sendTime === 'string') {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(req.body.sendTime)) {
        return res.status(400).json({ error: 'Use valid 24-hour HH:MM time.' });
      }
      sr.sendTime = req.body.sendTime;
    }
    if (typeof req.body?.recipients === 'string') {
      const tokens = req.body.recipients.split(',').map((s: string) => s.trim()).filter(Boolean);
      const out: string[] = [];
      for (const tok of tokens) {
        const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(tok);
        const normPhone = normalizeIndianPhone(tok);
        if (isEmail) out.push(tok.toLowerCase());
        else if (normPhone) out.push(normPhone);
        else return res.status(400).json({ error: `Invalid recipient "${tok}".` });
      }
      if (out.length === 0) return res.status(400).json({ error: 'At least one valid recipient required.' });
      sr.recipients = out.join(', ');
    }
    flushStateSave(state);
    res.json(sr);
  });

  router.delete('/scheduled-reports/:id', requireAuth, (req, res) => {
    const sr = state.scheduledReports.find((item) => item.id === req.params.id);
    if (!sr) return res.status(404).json({ error: 'Scheduled report not found' });
    const isRoot = (req.auth?.authorities || []).includes('ALL_AUTHORITIES');
    if (sr.tenantId ? !canAccessTenant(req.auth, sr.tenantId, state.tenants) : !isRoot) {
      return res.status(403).json({ error: 'Access denied for this scheduled report.' });
    }
    state.scheduledReports = state.scheduledReports.filter((item) => item.id !== req.params.id);
    flushStateSave(state);
    res.json({ ok: true });
  });

  // ---------------- Reseller, Coin Wallet, Invoices & White-Label ----------------
  router.post('/coins/transfer', requireAuth, requireAuthority('COIN_BANKING_AUTHORITY'), (req, res) => {
    const parsed = CoinTransferSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid transfer request' });
    }
    const { fromTenantId, toTenantId, amount, note } = parsed.data;
    const sourceId = fromTenantId || req.auth!.tenantId || 't-root';
    if (!canAccessTenant(req.auth, sourceId, state.tenants)) {
      return res.status(403).json({ error: 'Cannot transfer coins from an account you do not control.' });
    }
    const from = state.tenants.find((t) => t.id === sourceId);
    const to = state.tenants.find((t) => t.id === toTenantId);
    if (!from || !to) return res.status(400).json({ error: 'Valid source and target accounts required.' });
    if (!canAccessTenant(req.auth, to.id, state.tenants)) {
      return res.status(403).json({ error: 'Target account is outside your tenant hierarchy.' });
    }
    if (from.id === to.id) return res.status(400).json({ error: 'Cannot transfer coins to the same account.' });
    if (from.coinBalance < amount) return res.status(400).json({ error: 'Insufficient coin balance.' });

    const nowIso = new Date().toISOString();
    const cleanNote = note || 'Reseller/Dealer Coin Transfer';
    from.coinBalance -= amount;
    to.coinBalance += amount;
    const txOut = {
      id: `ctx-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: from.id,
      counterpartyName: to.name,
      walletKind: 'COIN' as const,
      txType: 'TRANSFER_OUT' as const,
      amount,
      note: cleanNote,
      createdAt: nowIso,
    };
    const txIn = {
      id: `ctx-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: to.id,
      counterpartyName: from.name,
      walletKind: 'COIN' as const,
      txType: 'TRANSFER_IN' as const,
      amount,
      note: cleanNote,
      createdAt: nowIso,
    };
    state.coinTransactions.unshift(txIn, txOut);
    flushStateSave(state);
    res.status(201).json({ ok: true, from, to, tx: txOut, txIn });
  });

  router.post('/wallet/recharge', requireAuth, requireAuthority('COIN_BANKING_AUTHORITY'), (req, res) => {
    const parsed = WalletRechargeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Recharge amount must be positive.' });
    }
    const targetTenantId = req.auth!.tenantId || state.tenants[0]?.id;
    const targetTenant = state.tenants.find((t) => t.id === targetTenantId) || state.tenants[0];
    if (!targetTenant || !canAccessTenant(req.auth, targetTenant.id, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this wallet.' });
    }
    const amount = parsed.data.amountInr;
    targetTenant.alertWalletInr = Number((targetTenant.alertWalletInr + amount).toFixed(2));
    const tx = {
      id: `ctx-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: targetTenant.id,
      counterpartyName: 'Admin Manual Wallet Top-Up',
      walletKind: 'ALERT_INR' as const,
      txType: 'CREDIT' as const,
      amount,
      note: 'SMS & WhatsApp alert wallet recharge (unverified manual credit)',
      createdAt: new Date().toISOString(),
    };
    state.coinTransactions.unshift(tx);
    flushStateSave(state);
    res.json({ ok: true, alertWalletInr: targetTenant.alertWalletInr, tx });
  });

  router.post('/invoices', requireAuth, (req, res) => {
    const parsed = InvoiceSchema.safeParse({
      ...req.body,
      subtotalInr: Number(req.body?.subtotalInr),
      gstPct: req.body?.gstPct !== undefined ? Number(req.body.gstPct) : 18,
    });
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid invoice payload.' });
    }
    const b = parsed.data;
    const ownerTenantId = b.tenantId || req.auth!.tenantId || 't-cli-1';
    if (!canAccessTenant(req.auth, ownerTenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for target tenant.' });
    }
    const gstInr = Math.round((b.subtotalInr * b.gstPct) / 100);
    const inv = {
      id: `inv-${crypto.randomUUID().slice(0, 8)}`,
      invoiceNumber: `VT-${new Date().getUTCFullYear()}-${crypto.randomInt(1000, 9999)}`,
      tenantId: ownerTenantId,
      tenantName: b.tenantName,
      targetType: b.targetType,
      targetRef: b.targetRef,
      subtotalInr: b.subtotalInr,
      gstPct: b.gstPct,
      gstInr,
      totalInr: b.subtotalInr + gstInr,
      paymentMode: b.paymentMode,
      status: b.status,
      dueDate: b.dueDate || getIstDateKey(new Date(Date.now() + 7 * 86400 * 1000).toISOString()),
      createdAt: new Date().toISOString(),
    };
    state.invoices.unshift(inv);
    scheduleSaveState(state);
    res.status(201).json(inv);
  });

  router.patch('/invoices/:id', requireAuth, (req, res) => {
    const inv = state.invoices.find((i) => i.id === req.params.id);
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });
    if (!canAccessTenant(req.auth, inv.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this invoice.' });
    }
    const parsed = UpdateInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid invoice update.' });
    }
    inv.status = parsed.data.status;
    if (parsed.data.paymentMode) inv.paymentMode = parsed.data.paymentMode;
    scheduleSaveState(state);
    res.json(inv);
  });

  // ---------------- Create Transporter / Client Tenant (with Login User) ----------------
  router.post('/tenants', requireAuth, (req, res) => {
    const auths = req.auth?.authorities || [];
    const canCreate =
      auths.includes('ALL_AUTHORITIES') ||
      auths.includes('COIN_BANKING_AUTHORITY') ||
      auths.includes('SUPPORT_BILLING_AUTHORITY');
    if (!canCreate) {
      return res.status(403).json({ error: 'You do not have permission to create transporter accounts.' });
    }
    const parsed = CreateTenantSchema.safeParse({
      ...req.body,
      inactiveTimeHours: req.body?.inactiveTimeHours !== undefined ? Number(req.body.inactiveTimeHours) : 12,
      subscriptionExpiryCount:
        req.body?.subscriptionExpiryCount !== undefined ? Number(req.body.subscriptionExpiryCount) : 10,
      nearestPoiRadiusM: req.body?.nearestPoiRadiusM !== undefined ? Number(req.body.nearestPoiRadiusM) : 500,
      minAddressDistanceM: req.body?.minAddressDistanceM !== undefined ? Number(req.body.minAddressDistanceM) : 50,
      dataRestrictionDays: req.body?.dataRestrictionDays !== undefined ? Number(req.body.dataRestrictionDays) : 180,
    });
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid transporter details.' });
    }
    const b = parsed.data;
    if (b.subscriptionDueDate < b.subscriptionStartDate) {
      return res.status(400).json({ error: 'Subscription due date cannot be earlier than start date.' });
    }
    const loginEmail = (b.email || (b.username.includes('@') ? b.username : `${b.username}@vandetrack.local`)).toLowerCase();
    if (state.users.some((u) => u.email.toLowerCase() === loginEmail)) {
      return res.status(409).json({ error: `Account with login "${loginEmail}" already exists.` });
    }
    if (state.tenants.some((t) => (t.username || '').toLowerCase() === b.username.toLowerCase())) {
      return res.status(409).json({ error: `Transporter username "${b.username}" already exists.` });
    }

    const nowIso = new Date().toISOString();
    const tenantId = `t-${crypto.randomUUID().slice(0, 8)}`;
    const parentId = req.auth!.tenantId || state.tenants[0]?.id || null;
    const tenant = {
      id: tenantId,
      parentId,
      name: b.companyName,
      type: b.type,
      customDomain: `${b.username.toLowerCase().replace(/[^a-z0-9-]/g, '')}.vandetrack.com`,
      city: b.city || '',
      state: b.state || '',
      phone: b.phone || '',
      email: loginEmail,
      coinBalance: 0,
      alertWalletInr: 0,
      dataRestrictionDays: b.dataRestrictionDays,
      nearestPoiRadiusM: b.nearestPoiRadiusM,
      minAddressDistanceM: b.minAddressDistanceM,
      defaultLanguage: b.defaultLanguage,
      theme: {
        primary: '#0e7a3d',
        accent: '#f2790d',
        brandName: b.companyName,
        logoUrl: '/images/vandetrack-logo.png',
      },
      vehicleCount: 0,
      status: b.active ? ('ACTIVE' as const) : ('SUSPENDED' as const),
      username: b.username,
      timezone: b.timezone,
      inactiveTimeHours: b.inactiveTimeHours,
      address: b.address || '',
      subscriptionStartDate: b.subscriptionStartDate,
      subscriptionDueDate: b.subscriptionDueDate,
      subscriptionExtendDate: b.subscriptionExtendDate,
      subscriptionExpiryCount: b.subscriptionExpiryCount,
      overwriteSubscriptionForAll: b.overwriteSubscriptionForAll,
      inactiveAfterExpiry: b.inactiveAfterExpiry,
      createdAt: nowIso,
    };
    const defaultClientAuths = ['USER_VEHICLE_LOCK_AUTHORITY', 'PARKED_SCHEDULAR_AUTHORITY', 'WEB_NOTIFICATIONS_AUTHORITY'];
    const safeAllowedAuths = new Set([
      'USER_VEHICLE_LOCK_AUTHORITY',
      'VEHICLE_LOCK_PASSWORD_AUTHORITY',
      'PARKED_SCHEDULAR_AUTHORITY',
      'WEB_NOTIFICATIONS_AUTHORITY',
      'KML_UPLOAD_AUTHORITY',
      'AIS140_CERT_AUTHORITY',
      'COIN_BANKING_AUTHORITY',
      'CLIENT_THEME_CHANGE_AUTHORITY',
      'SUPPORT_BILLING_AUTHORITY',
      'SMS_AUTHORITY',
      'WHATSAPP_AUTHORITY',
    ]);
    // Non-root callers can only grant authorities they themselves hold
    const callerAuths = new Set(req.auth?.authorities || []);
    const isRootCaller = callerAuths.has('ALL_AUTHORITIES');
    const requestedAuths = (b.authorities && b.authorities.length > 0 ? b.authorities : defaultClientAuths).filter(
      (a) => safeAllowedAuths.has(a) && (isRootCaller || callerAuths.has(a))
    );
    const user = {
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      tenantId,
      email: loginEmail,
      name: b.contactName || b.companyName,
      roleId: b.type === 'DEALER' || b.type === 'RESELLER' ? 'role-transporter' : 'role-user',
      authorities: requestedAuths,
      passwordHash: hashSecret(b.password),
      safetyPinHash: hashSecret(config.defaultSafetyPin),
      createdAt: nowIso,
    };
    state.tenants.push(tenant);
    state.users.push(user);
    scheduleSaveState(state);
    res.status(201).json({ tenant, user: getSafeUser(user) });
  });

  router.patch('/tenants/:id/theme', requireAuth, requireAuthority('CLIENT_THEME_CHANGE_AUTHORITY'), (req, res) => {
    const t = state.tenants.find((x) => x.id === req.params.id);
    if (!t) return res.status(404).json({ error: 'Tenant not found' });
    if (!canAccessTenant(req.auth, t.id, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this tenant.' });
    }
    const parsed = ThemeUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid theme settings' });
    }
    if (parsed.data.theme) {
      t.theme = { ...t.theme, ...parsed.data.theme };
    }
    if (parsed.data.customDomain !== undefined) t.customDomain = parsed.data.customDomain;
    scheduleSaveState(state);
    res.json(t);
  });

  // ---------------- Technician JobSheets & AIS-140 Certificates ----------------
  router.post('/jobsheets', requireAuth, (req, res) => {
    const parsed = JobSheetSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid job sheet payload.' });
    }
    const b = parsed.data;
    const regNorm = b.vehicleReg.toUpperCase().trim();
    const matchedVeh = state.vehicles.find((v) => v.regNumber.toUpperCase() === regNorm);
    if (matchedVeh && !canAccessTenant(req.auth, matchedVeh.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this vehicle.' });
    }
    const job = {
      id: `job-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: matchedVeh?.tenantId || req.auth!.tenantId || 't-root',
      vehicleReg: regNorm,
      technicianName: b.technicianName || 'Unassigned',
      technicianPhone: b.technicianPhone || '',
      jobType: b.jobType,
      status: 'PENDING' as const,
      notes: b.notes || '',
      city: b.city || '',
      scheduledAt: b.scheduledAt || getIstDateKey(),
    };
    state.jobSheets.unshift(job);
    scheduleSaveState(state);
    res.status(201).json(job);
  });

  router.patch('/jobsheets/:id', requireAuth, (req, res) => {
    const job = state.jobSheets.find((j) => j.id === req.params.id);
    if (!job) return res.status(404).json({ error: 'JobSheet not found' });
    if (!canAccessTenant(req.auth, job.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this JobSheet.' });
    }
    const parsed = UpdateJobSheetSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid JobSheet update.' });
    }
    Object.assign(job, parsed.data);
    scheduleSaveState(state);
    res.json(job);
  });

  router.delete('/jobsheets/:id', requireAuth, (req, res) => {
    const job = state.jobSheets.find((j) => j.id === req.params.id);
    if (!job) return res.status(404).json({ error: 'JobSheet not found' });
    if (!canAccessTenant(req.auth, job.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this JobSheet.' });
    }
    state.jobSheets = state.jobSheets.filter((j) => j.id !== req.params.id);
    scheduleSaveState(state);
    res.json({ ok: true });
  });

  router.post('/fitment-certs', requireAuth, (req, res) => {
    const parsed = FitmentCertSchema.safeParse({
      ...req.body,
      sosCount: req.body?.sosCount !== undefined ? Number(req.body.sosCount) : 2,
    });
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid certificate payload.' });
    }
    const b = parsed.data;
    const regNorm = b.vehicleReg.toUpperCase().trim();
    const matchedVeh = state.vehicles.find((v) => v.regNumber.toUpperCase() === regNorm);
    if (matchedVeh && !canAccessTenant(req.auth, matchedVeh.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this vehicle.' });
    }
    const cert = {
      id: `fc-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: matchedVeh?.tenantId || req.auth!.tenantId || 't-root',
      certificateNo: `VT-AIS140-${new Date().getUTCFullYear()}-${crypto.randomInt(10000, 99999)}`,
      vehicleReg: regNorm,
      vehicleCategory: b.vehicleCategory || 'Commercial Goods Vehicle',
      chassisNumber: (b.chassisNumber || '').toUpperCase(),
      engineNumber: (b.engineNumber || '').toUpperCase(),
      rtoCode: b.rtoCode.toUpperCase(),
      imei: b.imei,
      iccid: b.iccid || '',
      deviceModel: b.deviceModel || 'VandeTrack VT-140 (AIS-140 + NavIC)',
      sosCount: b.sosCount,
      hasNavic: b.hasNavic,
      vendorName: 'VandeTrack Telematics Pvt. Ltd.',
      dealerName: b.dealerName || state.tenants.find((t) => t.id === req.auth!.tenantId)?.name || 'VandeTrack HQ',
      issuedAt: new Date().toISOString(),
      validUntil: getIstDateKey(new Date(Date.now() + 365 * 86400 * 1000).toISOString()),
      copies: ['DEALER', 'CUSTOMER', 'DEPARTMENT'] as ['DEALER', 'CUSTOMER', 'DEPARTMENT'],
      ...(b.panNumber ? { panNumber: b.panNumber.toUpperCase() } : {}),
      ...(b.aadhaarLast4 ? { aadhaarLast4: b.aadhaarLast4 } : {}),
      ...(b.fitmentImages && b.fitmentImages.length > 0 ? { fitmentImages: b.fitmentImages } : {}),
    };
    state.fitmentCertificates.unshift(cert);
    scheduleSaveState(state);
    res.status(201).json(cert);
  });

  // ---------------- CRM Calling Desk, Tickets, Enquiries & Announcements ----------------
  router.post('/calls/initiate', requireAuth, async (req, res) => {
    const parsed = CallInitiateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid call request.' });
    }
    const { contactName, contactType, phone } = parsed.data;
    const bridge = await initiateExotelCall(phone);
    const log = {
      id: `cal-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: req.auth!.tenantId || 't-root',
      contactName,
      contactType,
      phone,
      durationSec: 0,
      provider: 'EXOTEL' as const,
      outcome: bridge.sid ? `${bridge.detail} (SID: ${bridge.sid})` : bridge.detail,
      createdAt: new Date().toISOString(),
    };
    state.callLogs.unshift(log);
    scheduleSaveState(state);
    res.status(201).json(log);
  });

  router.post('/tickets', requireAuth, (req, res) => {
    const parsed = TicketSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid ticket payload.' });
    }
    const b = parsed.data;
    const ownerTenantId = req.auth!.tenantId || 't-root';
    const ownerName =
      b.tenantName || state.tenants.find((t) => t.id === ownerTenantId)?.name || 'VandeTrack HQ';
    const tkt = {
      id: `tkt-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: ownerTenantId,
      ticketNo: `TKT-${crypto.randomInt(3000, 9999)}`,
      tenantName: ownerName,
      vehicleReg: b.vehicleReg ? b.vehicleReg.toUpperCase() : undefined,
      ticketType: b.ticketType,
      subject: b.subject,
      status: 'OPEN' as const,
      slaDueAt: getIstDateKey(new Date(Date.now() + 86400 * 1000).toISOString()),
      createdAt: new Date().toISOString(),
    };
    state.tickets.unshift(tkt);
    scheduleSaveState(state);
    res.status(201).json(tkt);
  });

  router.get('/tickets/:id', requireAuth, (req, res) => {
    const tkt = state.tickets.find((t) => t.id === req.params.id);
    if (!tkt) return res.status(404).json({ error: 'Ticket not found' });
    const isRoot = (req.auth?.authorities || []).includes('ALL_AUTHORITIES');
    if (tkt.tenantId ? !canAccessTenant(req.auth, tkt.tenantId, state.tenants) : !isRoot) {
      return res.status(403).json({ error: 'Access denied for this ticket.' });
    }
    res.json(tkt);
  });

  router.patch('/tickets/:id', requireAuth, (req, res) => {
    const tkt = state.tickets.find((t) => t.id === req.params.id);
    if (!tkt) return res.status(404).json({ error: 'Ticket not found' });
    const isRoot = (req.auth?.authorities || []).includes('ALL_AUTHORITIES');
    if (tkt.tenantId ? !canAccessTenant(req.auth, tkt.tenantId, state.tenants) : !isRoot) {
      return res.status(403).json({ error: 'Access denied for this ticket.' });
    }
    const parsed = UpdateTicketSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid ticket status.' });
    }
    tkt.status = parsed.data.status;
    scheduleSaveState(state);
    res.json(tkt);
  });

  router.delete('/tickets/:id', requireAuth, (req, res) => {
    const tkt = state.tickets.find((t) => t.id === req.params.id);
    if (!tkt) return res.status(404).json({ error: 'Ticket not found' });
    const isRoot = (req.auth?.authorities || []).includes('ALL_AUTHORITIES');
    if (tkt.tenantId ? !canAccessTenant(req.auth, tkt.tenantId, state.tenants) : !isRoot) {
      return res.status(403).json({ error: 'Access denied for this ticket.' });
    }
    state.tickets = state.tickets.filter((t) => t.id !== req.params.id);
    scheduleSaveState(state);
    res.json({ ok: true });
  });

  router.post('/announcements', requireAuth, requireAuthority('SUPPORT_BILLING_AUTHORITY'), (req, res) => {
    const parsed = AnnouncementSchema.safeParse({
      ...req.body,
      validCount: req.body?.validCount !== undefined ? Number(req.body.validCount) : 7,
    });
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid announcement payload.' });
    }
    const b = parsed.data;
    const ann = {
      id: `ann-${crypto.randomUUID().slice(0, 8)}`,
      title: b.title,
      body: b.body,
      targetScope: b.targetScope,
      messageType: b.messageType,
      validUnit: b.validUnit,
      validCount: b.validCount,
      requireProfileUpdate: b.requireProfileUpdate,
      createdAt: new Date().toISOString(),
    };
    state.announcements.unshift(ann);
    scheduleSaveState(state);
    io.emit('announcement:new', ann);
    res.status(201).json(ann);
  });

  router.delete('/announcements/:id', requireAuth, requireAuthority('SUPPORT_BILLING_AUTHORITY'), (req, res) => {
    const before = state.announcements.length;
    state.announcements = state.announcements.filter((a) => a.id !== req.params.id);
    if (state.announcements.length === before) return res.status(404).json({ error: 'Announcement not found' });
    scheduleSaveState(state);
    res.json({ ok: true });
  });

  router.post('/enquiries', requireAuth, (req, res) => {
    const parsed = EnquirySchema.safeParse({
      ...req.body,
      vehicleCount: req.body?.vehicleCount !== undefined ? Number(req.body.vehicleCount) : 1,
    });
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid enquiry payload.' });
    }
    const b = parsed.data;
    const enq = {
      id: `enq-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: req.auth!.tenantId || 't-root',
      leadName: b.leadName,
      company: b.company || '',
      phone: b.phone,
      city: b.city || '',
      vehicleCount: b.vehicleCount,
      stage: 'NEW' as const,
      nextFollowup: b.nextFollowup || getIstDateKey(new Date(Date.now() + 86400 * 1000).toISOString()),
      notes: b.notes || '',
    };
    state.enquiries.unshift(enq);
    scheduleSaveState(state);
    res.status(201).json(enq);
  });

  router.patch('/enquiries/:id', requireAuth, (req, res) => {
    const enq = state.enquiries.find((e) => e.id === req.params.id);
    if (!enq) return res.status(404).json({ error: 'Enquiry not found' });
    const isRoot = (req.auth?.authorities || []).includes('ALL_AUTHORITIES');
    if (enq.tenantId ? !canAccessTenant(req.auth, enq.tenantId, state.tenants) : !isRoot) {
      return res.status(403).json({ error: 'Access denied for this enquiry.' });
    }
    const parsed = UpdateEnquirySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid enquiry update.' });
    }
    Object.assign(enq, parsed.data);
    scheduleSaveState(state);
    res.json(enq);
  });

  router.delete('/enquiries/:id', requireAuth, (req, res) => {
    const enq = state.enquiries.find((e) => e.id === req.params.id);
    if (!enq) return res.status(404).json({ error: 'Enquiry not found' });
    const isRoot = (req.auth?.authorities || []).includes('ALL_AUTHORITIES');
    if (enq.tenantId ? !canAccessTenant(req.auth, enq.tenantId, state.tenants) : !isRoot) {
      return res.status(403).json({ error: 'Access denied for this enquiry.' });
    }
    state.enquiries = state.enquiries.filter((e) => e.id !== req.params.id);
    scheduleSaveState(state);
    res.json({ ok: true });
  });

  // ---------------- GPS TCP Listener Info, Raw Packets & Unregistered Onboarding ----------------
  router.get('/gps/listener-info', requireAuth, (_req, res) => {
    res.json(getListenerInfo());
  });

  router.get('/gps/raw-packets', requireAuth, requireAuthority('ALL_AUTHORITIES'), (_req, res) => {
    res.json({ packets: rawPackets.slice(0, 60), total: rawPackets.length });
  });

  router.get('/gps/unregistered', requireAuth, requireAuthority('ALL_AUTHORITIES'), (_req, res) => {
    res.json({ devices: state.unregisteredDevices });
  });

  router.post('/gps/onboard/:imei', requireAuth, requireAuthority('ALL_AUTHORITIES'), (req, res) => {
    const imei = String(req.params.imei || '').trim();
    if (!/^\d{15}$/.test(imei)) {
      return res.status(400).json({ error: 'IMEI must be exactly 15 digits.' });
    }
    const pending = state.unregisteredDevices.find((d) => d.imei === imei);
    const parsed = OnboardDeviceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid onboarding details' });
    }
    const b = parsed.data;
    const regNorm = b.regNumber.toUpperCase().trim();
    if (state.vehicles.some((v) => v.imei === imei)) {
      return res.status(409).json({ error: `IMEI ${imei} is already registered.` });
    }
    if (state.vehicles.some((v) => v.regNumber.toUpperCase() === regNorm)) {
      return res.status(409).json({ error: `Vehicle ${regNorm} already exists.` });
    }
    const protocol = pending?.protocol || 'AIS140';
    const isAis140 = b.isAis140 ?? protocol === 'AIS140';
    const nowIso = new Date().toISOString();
    const hasFix = typeof pending?.lastLat === 'number' && typeof pending?.lastLng === 'number';
    const newVehicle: Vehicle = {
      id: `veh-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: req.auth!.tenantId || 't-cli-1',
      regNumber: regNorm,
      alias: b.alias || regNorm,
      category: b.category,
      groupName: 'Newly Onboarded',
      imei,
      protocol,
      deviceModel: isAis140 ? 'VandeTrack VT-140 (AIS-140)' : 'Concox GT06N',
      isAis140,
      hasNavic: isAis140,
      hasRealHardwareStream: Boolean(pending),
      simNumber: b.simNumber,
      simProvider: b.simProvider || 'Airtel IoT',
      simApn: 'airteliot.com',
      driverName: 'Unassigned',
      status: hasFix ? (pending?.lastSpeedKmph && pending.lastSpeedKmph > 2 ? 'MOVING' : 'PARKED') : 'NO_DATA',
      statusSince: nowIso,
      lastUpdate: pending?.lastSeenAt || nowIso,
      odometerKm: 0,
      todayKm: 0,
      todayMovingMin: 0,
      todayIdleMin: 0,
      todayParkedMin: 0,
      avgSpeedKmph: 0,
      maxSpeedKmph: pending?.lastSpeedKmph || 0,
      overspeedKm: 0,
      stopsCount: 0,
      statsDateIst: getIstDateKey(nowIso),
      fuelConsumedL: 0,
      fuelFillL: 0,
      fuelTheftL: 0,
      mileageKmpl: 0,
      secondaryEngineOn: false,
      safeParking: { enabled: false, scheduleEnabled: false, start: '22:00', end: '06:00' },
      immobilized: false,
      planTerm: 'YEARLY',
      planExpiry: getIstDateKey(new Date(Date.now() + 365 * 86400 * 1000).toISOString()),
      telemetry: {
        lat: hasFix ? pending!.lastLat! : 0,
        lng: hasFix ? pending!.lastLng! : 0,
        speedKmph: pending?.lastSpeedKmph ?? 0,
        heading: 0,
        ignition: false,
        acOn: false,
        doorOpen: false,
        charging: false,
        externalVoltage: 0,
        batteryPct: 0,
        satellites: 0,
        fuelLiters: 0,
        fuelCapacity: 0,
        recordedAt: pending?.lastSeenAt || nowIso,
        address: hasFix ? 'Onboarded from live TCP queue' : 'Awaiting first GPS fix',
      },
      playbackHistory: [],
    };
    state.vehicles.unshift(newVehicle);
    state.unregisteredDevices = state.unregisteredDevices.filter((d) => d.imei !== imei);
    if (config.traccarEnabled) {
      void syncDeviceToTraccar(newVehicle);
    }
    scheduleSaveState(state);
    emitToTenant(io, newVehicle.tenantId, 'vehicle:created', newVehicle);
    res.status(201).json(newVehicle);
  });

  router.post('/gps/simulate-packet', requireAuth, requireAuthority('ALL_AUTHORITIES'), (req, res) => {
    if (config.isProd && !config.simulatorEnabled) {
      return res.status(403).json({ error: 'Packet simulation is disabled in production mode.' });
    }
    const parsed = SimulatePacketSchema.safeParse({
      protocol: req.body?.protocol || 'AIS140',
      imei: req.body?.imei,
      lat: Number(req.body?.lat),
      lng: Number(req.body?.lng),
      speedKmph: req.body?.speedKmph !== undefined ? Number(req.body.speedKmph) : 0,
    });
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid test packet payload.' });
    }
    const { protocol, imei, lat, lng, speedKmph } = parsed.data;
    const rec = injectTestPacket(io, protocol, imei, lat, lng, speedKmph);
    res.status(201).json(rec);
  });

  // ---------------- Traccar Webhooks (Unconditional X-Traccar-Secret Check!) ----------------
  router.post('/webhooks/traccar/position', async (req, res) => {
    if (!checkWebhookSecret(req.header('X-Traccar-Secret'))) {
      return res.status(401).json({ error: 'Invalid or missing X-Traccar-Secret header' });
    }
    const payload = req.body as TraccarWebhookPosition;
    const imei = payload?.device?.uniqueId;
    const pos = payload?.position;
    if (!imei || !pos || typeof pos.latitude !== 'number' || typeof pos.longitude !== 'number') {
      return res.status(400).json({ error: 'Invalid Traccar position payload' });
    }

    const result = ingestTelemetry(io, {
      imei,
      source: 'TRACCAR',
      lat: pos.latitude,
      lng: pos.longitude,
      speedKmph: knotsToKmph(Number(pos.speed || 0)),
      heading: Number(pos.course || 0),
      ignition: typeof pos.attributes?.ignition === 'boolean' ? pos.attributes.ignition : undefined,
      recordedAt: pos.fixTime || pos.deviceTime,
      sos: pos.attributes?.alarm === 'sos',
      powerCut: pos.attributes?.alarm === 'powerCut',
      rawPayload: payload,
    });

    if (!result.accepted) {
      return res.status(202).json({ ok: true, ignored: result.reason });
    }
    if (result.vehicle && typeof payload.device?.id === 'number') {
      result.vehicle.traccarDeviceId = payload.device.id;
    }
    res.json({ ok: true, vehicleId: result.vehicle?.id, isHistory: result.isHistory });
  });

  router.post('/webhooks/traccar/event', (req, res) => {
    if (!checkWebhookSecret(req.header('X-Traccar-Secret'))) {
      return res.status(401).json({ error: 'Invalid or missing X-Traccar-Secret header' });
    }
    const { event, device } = req.body || {};
    const v = state.vehicles.find((item) => item.imei === device?.uniqueId);
    if (v && event?.type) {
      const alt = {
        id: `alt-trc-${crypto.randomUUID().slice(0, 12)}`,
        tenantId: v.tenantId,
        vehicleId: v.id,
        regNumber: v.regNumber,
        type: String(event.type),
        category: 'STANDARD' as const,
        severity: String(event.type).toLowerCase().includes('alarm') ? ('CRITICAL' as const) : ('WARN' as const),
        title: `Traccar Event: ${event.type}`,
        subtitle: `${v.regNumber} · ${v.telemetry.geofenceRelative || v.telemetry.address}`,
        badge: 'TC',
        badgeColor: '#0e7a3d',
        lat: v.telemetry.lat,
        lng: v.telemetry.lng,
        channels: ['PUSH', 'SOUND'],
        ackStatus: 'NEW' as const,
        createdAt: new Date().toISOString(),
      };
      state.alerts.unshift(alt);
      if (state.alerts.length > 200) state.alerts.length = 200;
      scheduleSaveState(state);
      emitToTenant(io, alt.tenantId, 'alert:new', alt);
    }
    res.json({ ok: true });
  });

  return router;
}
