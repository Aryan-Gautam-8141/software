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
  setLiveAuthorityResolver,
  signJwt,
  verifySecret,
} from '../middleware/auth.js';
import {
  AlertBulkAckSchema,
  AlertPreferencesSchema,
  AlertRuleSchema,
  AnnouncementSchema,
  AssignUserRoleSchema,
  BulkImportVehiclesSchema,
  BulkUpdateVehiclesSchema,
  CallInitiateSchema,
  ChangePasswordSchema,
  ChangePinSchema,
  CoinTransferSchema,
  CreateDeviceStockSchema,
  CreateRoleSchema,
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
  UpdateDeviceStockSchema,
  UpdateDocumentSchema,
  UpdateDriverSchema,
  UpdateEnquirySchema,
  UpdateExpenseSchema,
  UpdateGeofenceSchema,
  UpdateInvoiceSchema,
  UpdateJobSheetSchema,
  UpdatePoiSchema,
  UpdateRoleSchema,
  UpdateTenantSchema,
  UpdateTicketSchema,
  UpdateTollSchema,
  UpdateVehicleSchema,
  VahanRcSchema,
  WalletRechargeSchema,
} from './schemas.js';
import { ALERT_EVENT_TYPES, ALERT_TEMPLATE_TOKENS } from '../services/alerts.js';
import {
  AUTHORITY_CATALOG,
  SYSTEM_ROLE_IDS,
  VALID_AUTHORITY_CODES,
  enrichRolesWithLiveUsers,
  enrichTenantsWithLiveStats,
  wouldCreateTenantCycle,
} from '../services/rbacCatalog.js';
import { normalizeIndianPhone, normalizeRtoCode, phoneDigits10 } from '../utils/validation.js';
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
import { buildGeofenceRelativeLabel, isInsideGeofence, parseKmlCoordinates } from '../services/geo.js';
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

function renderShareMapHtml(v: Vehicle, expiresAt: string, token: string): string {
  const safeReg = escapeHtml(v.regNumber);
  const safeAlias = escapeHtml(v.alias);
  const safeStatus = escapeHtml(v.status.replace(/_/g, ' '));
  const safeAddr = escapeHtml(v.telemetry.geofenceRelative || v.telemetry.address || 'Awaiting first GPS fix');
  const lat = Number.isFinite(v.telemetry.lat) ? v.telemetry.lat : 0;
  const lng = Number.isFinite(v.telemetry.lng) ? v.telemetry.lng : 0;
  const hasFix = !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001);
  const spd = Math.round(v.telemetry.speedKmph || 0);
  const exp = escapeHtml(
    new Date(expiresAt).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' IST'
  );
  const safeTokenJson = JSON.stringify(token);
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
    header{background:#0e7a3d;color:#fff;padding:12px 16px;display:flex;justify-content:space-between;align-items:center;gap:12px}
    header strong{font-size:16px}
    #map-wrap{position:relative;height:calc(100vh - 118px);width:100%}
    #map{height:100%;width:100%}
    #notice{position:absolute;top:14px;left:50%;transform:translateX(-50%);z-index:500;background:#fff;border:2px solid #f2790d;color:#0c1310;padding:10px 16px;border-radius:12px;font-size:13px;font-weight:600;box-shadow:0 8px 24px rgba(0,0,0,.15);max-width:90%;text-align:center}
    footer{padding:10px 16px;background:#fff;border-top:1px solid #d1fae5;display:flex;flex-wrap:wrap;gap:14px;font-size:13px}
    .pill{background:#f2790d;color:#fff;padding:3px 10px;border-radius:999px;font-weight:700;font-size:12px}
  </style>
</head>
<body>
  <header>
    <div><strong>VandeTrack Live</strong> · ${safeReg} (${safeAlias})</div>
    <span id="vt-status" class="pill">${safeStatus}</span>
  </header>
  <div id="map-wrap">
    <div id="map"></div>
    <div id="notice" style="display:${hasFix ? 'none' : 'block'}">Awaiting first GPS fix for ${safeReg} — this page auto-updates every 10s.</div>
  </div>
  <footer>
    <span><strong>Speed:</strong> <span id="vt-spd">${hasFix ? `${spd} km/h` : '—'}</span></span>
    <span><strong>Location:</strong> <span id="vt-addr">${safeAddr}</span></span>
    <span><strong>Coordinates:</strong> <span id="vt-coords">${hasFix ? `${lat.toFixed(5)}, ${lng.toFixed(5)}` : 'Pending GPS lock'}</span></span>
    <span><strong>Valid until:</strong> ${exp}</span>
  </footer>
  <script>
    const token = ${safeTokenJson};
    const initHasFix = ${hasFix ? 'true' : 'false'};
    const map = L.map('map').setView(initHasFix ? [${lat}, ${lng}] : [22.5, 78.9], initHasFix ? 14 : 5);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap contributors' }).addTo(map);
    let marker = initHasFix ? L.marker([${lat}, ${lng}]).addTo(map).bindPopup('<b>${safeReg}</b><br/>${spd} km/h').openPopup() : null;
    const poll = setInterval(async () => {
      try {
        const res = await fetch('/api/public/share/' + encodeURIComponent(token) + '?format=json');
        if (res.status === 410 || res.status === 404) {
          clearInterval(poll);
          const n = document.getElementById('notice');
          n.textContent = 'This temporary live tracking link has expired.';
          n.style.display = 'block';
          return;
        }
        if (!res.ok) return;
        const d = await res.json();
        const t = d.telemetry || {};
        const ok = Number.isFinite(t.lat) && Number.isFinite(t.lng) && !(Math.abs(t.lat) < 0.0001 && Math.abs(t.lng) < 0.0001);
        document.getElementById('vt-status').textContent = String(d.status || '').replace(/_/g, ' ');
        document.getElementById('vt-addr').textContent = t.geofenceRelative || t.address || 'Awaiting first GPS fix';
        if (ok) {
          document.getElementById('notice').style.display = 'none';
          const s = Math.round(t.speedKmph || 0);
          document.getElementById('vt-spd').textContent = s + ' km/h';
          document.getElementById('vt-coords').textContent = t.lat.toFixed(5) + ', ' + t.lng.toFixed(5);
          if (!marker) {
            marker = L.marker([t.lat, t.lng]).addTo(map);
            map.setView([t.lat, t.lng], 14);
          } else {
            marker.setLatLng([t.lat, t.lng]);
            map.panTo([t.lat, t.lng], { animate: true });
          }
          marker.bindPopup('<b>' + (d.regNumber || '') + '</b><br/>' + s + ' km/h');
        }
      } catch {}
    }, 10000);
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
    createdAt: user.createdAt,
  };
}

const DEFAULT_APN_BY_PROVIDER: Record<string, string> = {
  'Airtel IoT': 'airteliot.com',
  Jio: 'jionet',
  Vi: 'www',
  BSNL: 'bsnlnet',
};

function hasSimConflict(
  simDigits: string,
  exclude?: { vehicleId?: string; deviceId?: string; imei?: string }
): boolean {
  if (!simDigits) return false;
  const vehHit = state.vehicles.some((v) => {
    if (exclude?.vehicleId && v.id === exclude.vehicleId) return false;
    if (exclude?.imei && v.imei === exclude.imei) return false;
    return (
      v.simNumber.replace(/\D/g, '') === simDigits ||
      (v.secondarySimNumber ? v.secondarySimNumber.replace(/\D/g, '') === simDigits : false)
    );
  });
  if (vehHit) return true;
  if (!Array.isArray(state.devices)) return false;
  return state.devices.some((d) => {
    if (exclude?.deviceId && d.id === exclude.deviceId) return false;
    if (exclude?.imei && d.imei === exclude.imei) return false;
    return (
      d.simNumber.replace(/\D/g, '') === simDigits ||
      (d.secondarySimNumber ? d.secondarySimNumber.replace(/\D/g, '') === simDigits : false)
    );
  });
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

  // Live authority lookup so RBAC role edits & user reassignments take effect immediately
  setLiveAuthorityResolver((userId) => {
    const u = state.users.find((x) => x.id === userId);
    return u ? u.authorities : null;
  });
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
    const enrichedTenants = enrichTenantsWithLiveStats(scopedTenants, state.tenants, state.vehicles);
    const enrichedGeofences = scopedGeofences.map((gf) => {
      const insideRegs = scopedVehicles
        .filter(
          (v) =>
            Number.isFinite(v.telemetry.lat) &&
            Number.isFinite(v.telemetry.lng) &&
            !(Math.abs(v.telemetry.lat) < 0.0001 && Math.abs(v.telemetry.lng) < 0.0001) &&
            isInsideGeofence({ lat: v.telemetry.lat, lng: v.telemetry.lng }, gf)
        )
        .map((v) => v.regNumber);
      return {
        ...gf,
        assignedVehicleCount: scopedVehicles.length,
        insideVehicleCount: insideRegs.length,
        insideVehicleRegs: insideRegs,
      };
    });
    res.json({
      brand: enrichedTenants[0] || state.tenants[0],
      simulatorEnabled: config.simulatorEnabled,
      counts,
      tenants: enrichedTenants,
      vehicles: scopedVehicles,
      geofences: enrichedGeofences,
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
      roles: enrichRolesWithLiveUsers(
        state.roles,
        state.users.filter((u) => allowed.has(u.tenantId))
      ),
      users: state.users.filter((u) => allowed.has(u.tenantId)).map(getSafeUser),
      authorityCatalog: AUTHORITY_CATALOG,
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
    const targetTenant = state.tenants.find((t) => t.id === targetTenantId);
    if (!targetTenant) {
      return res.status(404).json({ error: 'Selected transporter account does not exist.' });
    }
    if (!canAccessTenant(req.auth, targetTenant.id, state.tenants)) {
      return res.status(403).json({ error: 'Access denied: cannot register vehicle under another tenant.' });
    }
    const existingStock = Array.isArray(state.devices)
      ? state.devices.find((d) => d.imei === b.imei)
      : undefined;
    if (existingStock && !canAccessTenant(req.auth, existingStock.tenantId, state.tenants)) {
      return res.status(403).json({
        error: `IMEI ${b.imei} belongs to another organization's device stock inventory.`,
      });
    }
    if (targetTenant.status === 'SUSPENDED') {
      return res.status(409).json({
        error: `Cannot register vehicle under suspended account "${targetTenant.name}". Activate the account first.`,
      });
    }
    if (state.vehicles.some((v) => v.imei === b.imei)) {
      return res.status(409).json({ error: `IMEI ${b.imei} is already registered.` });
    }
    if (state.vehicles.some((v) => v.regNumber.toUpperCase() === regNorm)) {
      return res.status(409).json({ error: `Vehicle ${regNorm} is already registered.` });
    }
    const simDigits = b.simNumber.replace(/\D/g, '');
    if (hasSimConflict(simDigits, { imei: b.imei })) {
      return res.status(409).json({ error: `SIM number ${b.simNumber} is already assigned to another vehicle or device.` });
    }
    const resolvedSecondarySim = b.secondarySimNumber ?? existingStock?.secondarySimNumber;
    const secSimDigits = resolvedSecondarySim ? resolvedSecondarySim.replace(/\D/g, '') : '';
    if (secSimDigits) {
      if (secSimDigits === simDigits) {
        return res.status(400).json({ error: 'Secondary SIM number must be different from Primary SIM number.' });
      }
      if (hasSimConflict(secSimDigits, { imei: b.imei })) {
        return res.status(409).json({
          error: `Secondary SIM number ${resolvedSecondarySim} is already assigned to another vehicle or device.`,
        });
      }
    }

    // Enforce hardware protocol coherence & inherit missing metadata from paired stock device
    const resolvedProtocol = b.protocol || existingStock?.protocol || (b.isAis140 ? 'AIS140' : 'GT06');
    if (resolvedProtocol !== 'AIS140' && (b.isAis140 === true || b.hasNavic === true)) {
      return res.status(400).json({
        error: `${resolvedProtocol} protocol cannot be marked as AIS-140 Certified or IRNSS/NavIC.`,
      });
    }
    const isAis140 =
      resolvedProtocol === 'AIS140'
        ? (b.isAis140 ?? existingStock?.isAis140 ?? true)
        : Boolean(!['GT06', 'TELTONIKA', 'TK103'].includes(resolvedProtocol) && b.isAis140);
    const hasNavic =
      resolvedProtocol === 'AIS140'
        ? (b.hasNavic ?? existingStock?.hasNavic ?? isAis140)
        : Boolean(!['GT06', 'TELTONIKA', 'TK103'].includes(resolvedProtocol) && isAis140 && b.hasNavic);

    const resolvedVts = b.vtsNumber ?? existingStock?.vtsNumber;
    if (resolvedVts) {
      const vtsUpper = resolvedVts.toUpperCase();
      const vtsVehDup = state.vehicles.some((v) => (v.vtsNumber || '').toUpperCase() === vtsUpper);
      const vtsDevDup =
        Array.isArray(state.devices) &&
        state.devices.some((d) => d.imei !== b.imei && (d.vtsNumber || '').toUpperCase() === vtsUpper);
      if (vtsVehDup || vtsDevDup) {
        return res.status(409).json({ error: `VTS Serial ${vtsUpper} is already registered on another vehicle or device.` });
      }
    }

    // Sanitize & validate vehicle attributes (RTO code, overspeed limit, chassis/engine, ICCID, SOS count)
    const cleanAttributes: Record<string, string> = {};
    if (b.attributes) {
      for (const [k, rawVal] of Object.entries(b.attributes)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        cleanAttributes[k] = rawVal.trim();
      }
    }
    if (existingStock?.iccid && !cleanAttributes.iccid) {
      cleanAttributes.iccid = existingStock.iccid;
    }
    if (existingStock && cleanAttributes.sosCount === undefined) {
      cleanAttributes.sosCount = String(existingStock.sosCount);
    }
    if (cleanAttributes.iccid) {
      const iccidUpper = cleanAttributes.iccid.toUpperCase();
      if (!/^[A-Z0-9]{18,22}$/.test(iccidUpper)) {
        return res.status(400).json({ error: 'eSIM ICCID must be 18–22 alphanumeric characters (no spaces).' });
      }
      const iccidVehDup = state.vehicles.some((v) => (v.attributes?.iccid || '').toUpperCase() === iccidUpper);
      const iccidDevDup =
        Array.isArray(state.devices) &&
        state.devices.some((d) => d.imei !== b.imei && (d.iccid || '').toUpperCase() === iccidUpper);
      if (iccidVehDup || iccidDevDup) {
        return res.status(409).json({ error: `eSIM ICCID ${iccidUpper} is already assigned to another vehicle or device.` });
      }
      cleanAttributes.iccid = iccidUpper;
    }
    if (cleanAttributes.rtoCode) {
      const normRto = normalizeRtoCode(cleanAttributes.rtoCode);
      if (!normRto) {
        return res.status(400).json({ error: 'Enter a valid Indian RTO code (e.g. RJ-14).' });
      }
      cleanAttributes.rtoCode = normRto;
    }
    if (cleanAttributes.overspeedLimitKmph) {
      const lim = Number(cleanAttributes.overspeedLimitKmph);
      if (!Number.isFinite(lim) || lim < 20 || lim > 200) {
        return res.status(400).json({ error: 'Overspeed limit must be between 20 and 200 km/h.' });
      }
      cleanAttributes.overspeedLimitKmph = String(Math.round(lim));
    }
    if (cleanAttributes.chassisNumber) {
      const ch = cleanAttributes.chassisNumber.toUpperCase();
      if (!/^[A-Z0-9\-/]{3,40}$/.test(ch)) {
        return res.status(400).json({ error: 'Chassis number must be 3–40 chars (letters, digits, -, /).' });
      }
      cleanAttributes.chassisNumber = ch;
    }
    if (cleanAttributes.engineNumber) {
      const en = cleanAttributes.engineNumber.toUpperCase();
      if (!/^[A-Z0-9\-/]{3,40}$/.test(en)) {
        return res.status(400).json({ error: 'Engine number must be 3–40 chars (letters, digits, -, /).' });
      }
      cleanAttributes.engineNumber = en;
    }
    if (cleanAttributes.sosCount !== undefined && cleanAttributes.sosCount !== '') {
      const sc = Number(cleanAttributes.sosCount);
      const minSos = resolvedProtocol === 'AIS140' ? 1 : 0;
      if (!Number.isInteger(sc) || sc < minSos || sc > 8) {
        return res.status(400).json({
          error:
            resolvedProtocol === 'AIS140'
              ? 'AIS-140 devices require 1–8 SOS panic buttons.'
              : 'SOS panic buttons must be a whole number between 0 and 8.',
        });
      }
      cleanAttributes.sosCount = String(sc);
    }

    const nowIso = new Date().toISOString();
    const hasCoords = typeof b.lat === 'number' && typeof b.lng === 'number';
    const simProvider = b.simProvider || existingStock?.simProvider || 'Airtel IoT';
    const secondarySimProvider = resolvedSecondarySim
      ? b.secondarySimProvider ||
        existingStock?.secondarySimProvider ||
        (simProvider === 'Jio' ? 'Airtel IoT' : 'Jio')
      : undefined;
    const secondarySimApn = resolvedSecondarySim
      ? b.secondarySimApn ||
        existingStock?.secondarySimApn ||
        (secondarySimProvider ? DEFAULT_APN_BY_PROVIDER[secondarySimProvider] : undefined)
      : undefined;
    const newVehicle: Vehicle = {
      id: `veh-${crypto.randomUUID().slice(0, 12)}`,
      tenantId: targetTenant.id,
      regNumber: regNorm,
      alias: b.alias || regNorm,
      category: b.category,
      groupName: b.groupName || 'General',
      imei: b.imei,
      vtsNumber: resolvedVts || undefined,
      protocol: resolvedProtocol,
      deviceModel:
        b.deviceModel ||
        existingStock?.deviceModel ||
        (isAis140 ? 'VandeTrack VT-140 (AIS-140)' : 'Concox GT06N'),
      isAis140,
      hasNavic,
      hasRealHardwareStream: false,
      simNumber: b.simNumber,
      simProvider,
      simApn: b.simApn || existingStock?.simApn || DEFAULT_APN_BY_PROVIDER[simProvider] || 'airteliot.com',
      ...(resolvedSecondarySim
        ? {
            secondarySimNumber: resolvedSecondarySim,
            secondarySimProvider,
            secondarySimApn,
          }
        : {}),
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
        fuelCapacity: b.category === 'EV' ? 0 : (b.fuelCapacity ?? 0),
        recordedAt: nowIso,
        address: b.address || 'Awaiting first GPS fix',
      },
      playbackHistory: [],
      ...(Object.keys(cleanAttributes).length > 0 ? { attributes: cleanAttributes } : {}),
    };
    state.vehicles.unshift(newVehicle);
    // Remove from unregistered queue if present & mark matching stock device as ASSIGNED
    state.unregisteredDevices = state.unregisteredDevices.filter((d) => d.imei !== b.imei);
    if (Array.isArray(state.devices)) {
      const stocked = state.devices.find((d) => d.imei === b.imei);
      if (stocked) {
        stocked.status = 'ASSIGNED';
        stocked.assignedVehicleId = newVehicle.id;
        stocked.tenantId = newVehicle.tenantId;
        stocked.secondarySimNumber = newVehicle.secondarySimNumber;
        stocked.secondarySimProvider = newVehicle.secondarySimProvider;
        stocked.secondarySimApn = newVehicle.secondarySimApn;
      }
    }
    if (config.traccarEnabled) {
      void syncDeviceToTraccar(newVehicle);
    }
    flushStateSave(state);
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
    const b = parsed.data;
    const prevReg = v.regNumber;
    if (b.regNumber !== undefined) {
      const regNorm = b.regNumber.toUpperCase().trim();
      if (state.vehicles.some((other) => other.id !== v.id && other.regNumber.toUpperCase() === regNorm)) {
        return res.status(409).json({ error: `Vehicle registration ${regNorm} already exists.` });
      }
      v.regNumber = regNorm;
    }
    const nextPrimarySim = b.simNumber !== undefined ? b.simNumber : v.simNumber;
    const nextPrimaryDigits = nextPrimarySim.replace(/\D/g, '');
    if (b.simNumber !== undefined && hasSimConflict(nextPrimaryDigits, { vehicleId: v.id, imei: v.imei })) {
      return res.status(409).json({ error: `SIM number ${b.simNumber} is already assigned to another vehicle or device.` });
    }
    const nextSecondarySim =
      b.secondarySimNumber !== undefined ? (b.secondarySimNumber || undefined) : v.secondarySimNumber;
    const nextSecDigits = nextSecondarySim ? nextSecondarySim.replace(/\D/g, '') : '';
    if (nextSecDigits) {
      if (nextSecDigits === nextPrimaryDigits) {
        return res.status(400).json({ error: 'Secondary SIM number must be different from Primary SIM number.' });
      }
      if (hasSimConflict(nextSecDigits, { vehicleId: v.id, imei: v.imei })) {
        return res.status(409).json({
          error: `Secondary SIM number ${nextSecondarySim} is already assigned to another vehicle or device.`,
        });
      }
    }
    const {
      fuelCapacity,
      regNumber: _ignoredReg,
      secondarySimNumber: _ignoredSecSim,
      secondarySimProvider: _ignoredSecProv,
      secondarySimApn: _ignoredSecApn,
      ...rest
    } = b;
    Object.assign(v, rest);
    if (nextSecondarySim) {
      v.secondarySimNumber = nextSecondarySim;
      const nextSecProv =
        b.secondarySimProvider ?? v.secondarySimProvider ?? (v.simProvider === 'Jio' ? 'Airtel IoT' : 'Jio');
      v.secondarySimProvider = nextSecProv;
      v.secondarySimApn =
        b.secondarySimApn !== undefined
          ? b.secondarySimApn || DEFAULT_APN_BY_PROVIDER[nextSecProv] || 'jionet'
          : b.secondarySimProvider !== undefined
            ? DEFAULT_APN_BY_PROVIDER[nextSecProv] || v.secondarySimApn
            : v.secondarySimApn || DEFAULT_APN_BY_PROVIDER[nextSecProv] || 'jionet';
    } else if (b.secondarySimNumber === '') {
      v.secondarySimNumber = undefined;
      v.secondarySimProvider = undefined;
      v.secondarySimApn = undefined;
    }
    if (fuelCapacity !== undefined) {
      v.telemetry.fuelCapacity = fuelCapacity;
    }
    // Keep paired stock device record in sync with any hardware/SIM updates on the vehicle
    if (Array.isArray(state.devices)) {
      const pairedDev = state.devices.find((d) => d.assignedVehicleId === v.id || d.imei === v.imei);
      if (pairedDev) {
        if (b.simNumber !== undefined) pairedDev.simNumber = v.simNumber;
        if (b.simProvider !== undefined) pairedDev.simProvider = v.simProvider;
        if (b.simApn !== undefined) pairedDev.simApn = v.simApn;
        pairedDev.secondarySimNumber = v.secondarySimNumber;
        pairedDev.secondarySimProvider = v.secondarySimProvider;
        pairedDev.secondarySimApn = v.secondarySimApn;
        if (b.vtsNumber !== undefined) pairedDev.vtsNumber = v.vtsNumber || undefined;
        if (b.deviceModel !== undefined) pairedDev.deviceModel = v.deviceModel;
        if (b.protocol === 'AIS140' || b.protocol === 'GT06' || b.protocol === 'TELTONIKA' || b.protocol === 'TK103') pairedDev.protocol = b.protocol;
        if (b.isAis140 !== undefined) pairedDev.isAis140 = b.isAis140;
        if (b.hasNavic !== undefined) pairedDev.hasNavic = b.hasNavic;
      }
    }
    // Cascade registration rename across documents, expenses, tolls & alerts so history never splits
    if (b.regNumber !== undefined && v.regNumber !== prevReg) {
      for (const doc of state.documents) {
        if (doc.vehicleId === v.id) doc.regNumber = v.regNumber;
      }
      for (const exp of state.expenses) {
        if (exp.vehicleId === v.id) exp.regNumber = v.regNumber;
      }
      for (const tol of state.tolls) {
        if (tol.vehicleReg.toUpperCase() === prevReg.toUpperCase()) tol.vehicleReg = v.regNumber;
      }
      for (const alt of state.alerts) {
        if (alt.vehicleId === v.id) alt.regNumber = v.regNumber;
      }
    }
    flushStateSave(state);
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
    // Revoke any active public share links & clean up orphaned documents tied to the deleted vehicle
    state.shareLinks = state.shareLinks.filter((l) => l.vehicleId !== removed.id);
    state.documents = state.documents.filter((d) => d.vehicleId !== removed.id);
    // Clear dangling vehicle assignments on drivers & release paired stock device back to STOCK
    for (const d of state.drivers) {
      if (d.assignedVehicleId === removed.id) {
        d.assignedVehicleId = undefined;
      }
    }
    if (Array.isArray(state.devices)) {
      for (const dev of state.devices) {
        if (dev.assignedVehicleId === removed.id || dev.imei === removed.imei) {
          dev.status = 'STOCK';
          dev.assignedVehicleId = undefined;
        }
      }
    }
    flushStateSave(state);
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
      const bulkTenant = state.tenants.find((t) => t.id === targetTenantId);
      if (!bulkTenant) {
        errors.push({ row: idx + 1, imei: b.imei, regNumber: regNorm, error: 'Target tenant not found' });
        return;
      }
      if (!canAccessTenant(req.auth, targetTenantId, state.tenants)) {
        errors.push({ row: idx + 1, imei: b.imei, regNumber: regNorm, error: 'Cross-tenant access denied' });
        return;
      }
      if (bulkTenant.status === 'SUSPENDED') {
        errors.push({ row: idx + 1, imei: b.imei, regNumber: regNorm, error: 'Target account is suspended' });
        return;
      }
      if (state.vehicles.some((v) => v.imei === b.imei)) {
        errors.push({ row: idx + 1, imei: b.imei, regNumber: regNorm, error: 'Duplicate IMEI' });
        return;
      }
      const bulkStocked = Array.isArray(state.devices)
        ? state.devices.find((d) => d.imei === b.imei)
        : undefined;
      if (bulkStocked && !canAccessTenant(req.auth, bulkStocked.tenantId, state.tenants)) {
        errors.push({ row: idx + 1, imei: b.imei, regNumber: regNorm, error: 'IMEI belongs to another tenant inventory' });
        return;
      }
      if (state.vehicles.some((v) => v.regNumber.toUpperCase() === regNorm)) {
        errors.push({ row: idx + 1, imei: b.imei, regNumber: regNorm, error: 'Duplicate vehicle number' });
        return;
      }
      if (hasSimConflict(b.simNumber.replace(/\D/g, ''), { imei: b.imei })) {
        errors.push({ row: idx + 1, imei: b.imei, regNumber: regNorm, error: 'Duplicate SIM number' });
        return;
      }
      const bulkProto = b.protocol || bulkStocked?.protocol || (b.isAis140 ? 'AIS140' : 'GT06');
      if (bulkProto !== 'AIS140' && (b.isAis140 === true || b.hasNavic === true)) {
        errors.push({ row: idx + 1, imei: b.imei, regNumber: regNorm, error: `${bulkProto} cannot enable AIS-140 / NavIC` });
        return;
      }
      const isAis140 =
        bulkProto === 'AIS140' ? (b.isAis140 ?? bulkStocked?.isAis140 ?? true) : Boolean(!['GT06', 'TELTONIKA', 'TK103'].includes(bulkProto) && b.isAis140);
      const bulkNavic =
        bulkProto === 'AIS140' ? (b.hasNavic ?? bulkStocked?.hasNavic ?? isAis140) : false;
      const bulkSimProvider = b.simProvider || bulkStocked?.simProvider || 'Airtel IoT';
      const hasCoords = typeof b.lat === 'number' && typeof b.lng === 'number';
      const newVehicle: Vehicle = {
        id: `veh-${crypto.randomUUID().slice(0, 12)}`,
        tenantId: targetTenantId,
        regNumber: regNorm,
        alias: b.alias || regNorm,
        category: b.category,
        groupName: b.groupName || 'Bulk Imported',
        imei: b.imei,
        vtsNumber: b.vtsNumber || bulkStocked?.vtsNumber || undefined,
        protocol: bulkProto,
        deviceModel: b.deviceModel || bulkStocked?.deviceModel || (isAis140 ? 'VandeTrack VT-140 (AIS-140)' : 'Concox GT06N'),
        isAis140,
        hasNavic: bulkNavic,
        hasRealHardwareStream: false,
        simNumber: b.simNumber,
        simProvider: bulkSimProvider,
        simApn: b.simApn || bulkStocked?.simApn || DEFAULT_APN_BY_PROVIDER[bulkSimProvider] || 'airteliot.com',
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
      if (bulkStocked) {
        bulkStocked.status = 'ASSIGNED';
        bulkStocked.assignedVehicleId = newVehicle.id;
        bulkStocked.tenantId = newVehicle.tenantId;
      }
      if (config.traccarEnabled) {
        void syncDeviceToTraccar(newVehicle);
      }
      imported.push(newVehicle);
      emitToTenant(io, newVehicle.tenantId, 'vehicle:created', newVehicle);
    });

    if (imported.length > 0) flushStateSave(state);
    res.status(201).json({ importedCount: imported.length, errorCount: errors.length, imported, errors });
  });

  // ---------------- Standalone Device Stock Inventory (Add Device Tab) ----------------
  router.get('/devices', requireAuth, (req, res) => {
    if (!Array.isArray(state.devices)) state.devices = [];
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : '';
    const tenantFilter = typeof req.query.tenantId === 'string' ? req.query.tenantId.trim() : '';
    const devices = state.devices
      .filter((d) => allowed.has(d.tenantId))
      .filter((d) => !tenantFilter || d.tenantId === tenantFilter)
      .filter((d) => !statusFilter || statusFilter === 'ALL' || d.status === statusFilter);
    res.json({ devices });
  });

  router.post('/devices', requireAuth, (req, res) => {
    if (!Array.isArray(state.devices)) state.devices = [];
    const parsed = CreateDeviceStockSchema.safeParse({
      ...req.body,
      sosCount:
        req.body?.sosCount !== undefined && req.body?.sosCount !== ''
          ? Number(req.body.sosCount)
          : undefined,
    });
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid device payload' });
    }
    const b = parsed.data;
    const targetTenantId = b.tenantId || req.auth!.tenantId || 't-cli-1';
    const targetTenant = state.tenants.find((t) => t.id === targetTenantId);
    if (!targetTenant) {
      return res.status(404).json({ error: 'Selected transporter account does not exist.' });
    }
    if (!canAccessTenant(req.auth, targetTenant.id, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for target tenant.' });
    }
    if (targetTenant.status === 'SUSPENDED') {
      return res.status(409).json({
        error: `Cannot assign hardware to suspended account "${targetTenant.name}". Activate the account first.`,
      });
    }
    // Enforce hardware protocol coherence (non-AIS140 protocols cannot be AIS-140 Dual-IP / NavIC)
    if (b.protocol && b.protocol !== 'AIS140' && (b.isAis140 === true || b.hasNavic === true)) {
      return res.status(400).json({
        error: `${b.protocol} protocol cannot be marked as AIS-140 Certified or IRNSS/NavIC. Switch protocol to AIS-140.`,
      });
    }
    const isAis140 = b.protocol === 'AIS140' ? (b.isAis140 ?? true) : false;
    const hasNavic = b.protocol === 'AIS140' ? (b.hasNavic ?? isAis140) : false;
    const sosCount = b.sosCount !== undefined ? b.sosCount : b.protocol === 'AIS140' ? 2 : 1;
    if (b.protocol === 'AIS140' && sosCount < 1) {
      return res.status(400).json({
        error: 'AIS-140 / NavIC devices require at least 1 SOS panic button (1–8).',
      });
    }
    if (state.vehicles.some((v) => v.imei === b.imei) || state.devices.some((d) => d.imei === b.imei)) {
      return res.status(409).json({ error: `Device with IMEI ${b.imei} is already registered.` });
    }
    const simDigits = b.simNumber.replace(/\D/g, '');
    if (hasSimConflict(simDigits)) {
      return res.status(409).json({ error: `SIM number ${b.simNumber} is already assigned to another device.` });
    }
    const secSimDigits = b.secondarySimNumber ? b.secondarySimNumber.replace(/\D/g, '') : '';
    if (secSimDigits) {
      if (secSimDigits === simDigits) {
        return res.status(400).json({ error: 'Secondary SIM number must be different from Primary SIM number.' });
      }
      if (hasSimConflict(secSimDigits)) {
        return res.status(409).json({
          error: `Secondary SIM number ${b.secondarySimNumber} is already assigned to another device.`,
        });
      }
    }
    if (b.iccid) {
      const iccidUpper = b.iccid.toUpperCase();
      if (
        state.devices.some((d) => (d.iccid || '').toUpperCase() === iccidUpper) ||
        state.vehicles.some((v) => (v.attributes?.iccid || '').toUpperCase() === iccidUpper)
      ) {
        return res.status(409).json({ error: `eSIM ICCID ${iccidUpper} is already assigned to another device.` });
      }
    }
    if (b.vtsNumber) {
      const vtsUpper = b.vtsNumber.toUpperCase();
      if (
        state.devices.some((d) => (d.vtsNumber || '').toUpperCase() === vtsUpper) ||
        state.vehicles.some((v) => (v.vtsNumber || '').toUpperCase() === vtsUpper)
      ) {
        return res.status(409).json({ error: `VTS Serial ${vtsUpper} is already registered on another device.` });
      }
    }
    const secProvider = b.secondarySimNumber
      ? b.secondarySimProvider || (b.simProvider === 'Jio' ? 'Airtel IoT' : 'Jio')
      : undefined;
    const secApn = b.secondarySimNumber
      ? b.secondarySimApn || (secProvider ? DEFAULT_APN_BY_PROVIDER[secProvider] : undefined)
      : undefined;
    const dev = {
      id: `dev-${crypto.randomUUID().slice(0, 10)}`,
      tenantId: targetTenant.id,
      imei: b.imei,
      protocol: b.protocol,
      deviceModel: b.deviceModel?.trim() || (isAis140 ? 'VandeTrack VT-140 (AIS-140)' : 'Concox GT06N'),
      vtsNumber: b.vtsNumber || undefined,
      iccid: b.iccid || undefined,
      simNumber: b.simNumber,
      simProvider: b.simProvider,
      simApn: b.simApn || DEFAULT_APN_BY_PROVIDER[b.simProvider] || 'airteliot.com',
      ...(b.secondarySimNumber
        ? {
            secondarySimNumber: b.secondarySimNumber,
            secondarySimProvider: secProvider,
            secondarySimApn: secApn,
          }
        : {}),
      isAis140,
      hasNavic,
      sosCount,
      status: 'STOCK' as const,
      createdAt: new Date().toISOString(),
    };
    state.devices.unshift(dev);
    state.unregisteredDevices = state.unregisteredDevices.filter((u) => u.imei !== b.imei);
    flushStateSave(state);
    res.status(201).json(dev);
  });

  router.patch('/devices/:id', requireAuth, (req, res) => {
    if (!Array.isArray(state.devices)) state.devices = [];
    const dev = state.devices.find((d) => d.id === req.params.id);
    if (!dev) return res.status(404).json({ error: 'Device not found' });
    if (!canAccessTenant(req.auth, dev.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this device.' });
    }
    if (dev.status === 'ASSIGNED') {
      return res.status(409).json({
        error: 'Device is already paired to an active vehicle. Edit hardware details from the Vehicle Edit modal.',
      });
    }
    const parsed = UpdateDeviceStockSchema.safeParse({
      ...req.body,
      sosCount:
        req.body?.sosCount !== undefined && req.body?.sosCount !== ''
          ? Number(req.body.sosCount)
          : undefined,
    });
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid device update payload' });
    }
    const b = parsed.data;
    if (b.tenantId !== undefined && b.tenantId !== dev.tenantId) {
      const targetTenant = state.tenants.find((t) => t.id === b.tenantId);
      if (!targetTenant) return res.status(404).json({ error: 'Target transporter account not found.' });
      if (!canAccessTenant(req.auth, targetTenant.id, state.tenants)) {
        return res.status(403).json({ error: 'Access denied for target transporter.' });
      }
      if (targetTenant.status === 'SUSPENDED') {
        return res.status(409).json({ error: `Cannot assign device to suspended account "${targetTenant.name}".` });
      }
    }
    const nextProtocol = b.protocol ?? dev.protocol;
    const nextIsAis140 =
      nextProtocol !== 'AIS140'
        ? b.isAis140 === true
          ? true
          : false
        : b.isAis140 !== undefined
          ? b.isAis140
          : dev.isAis140;
    const nextHasNavic =
      nextProtocol !== 'AIS140'
        ? b.hasNavic === true
          ? true
          : false
        : b.hasNavic !== undefined
          ? b.hasNavic
          : dev.hasNavic;
    if (nextProtocol !== 'AIS140' && (nextIsAis140 || nextHasNavic)) {
      return res.status(400).json({
        error: `${nextProtocol} protocol cannot enable AIS-140 Dual-IP or IRNSS/NavIC.`,
      });
    }
    const nextSos = b.sosCount !== undefined ? b.sosCount : dev.sosCount;
    if (nextProtocol === 'AIS140' && nextSos < 1) {
      return res.status(400).json({ error: 'AIS-140 / NavIC devices require at least 1 SOS panic button.' });
    }
    const nextPrimarySim = b.simNumber !== undefined ? b.simNumber : dev.simNumber;
    const nextPrimaryDigits = nextPrimarySim.replace(/\D/g, '');
    if (b.simNumber !== undefined && hasSimConflict(nextPrimaryDigits, { deviceId: dev.id, imei: dev.imei })) {
      return res.status(409).json({ error: `SIM number ${b.simNumber} is already assigned to another device.` });
    }
    const nextSecSim =
      b.secondarySimNumber !== undefined ? (b.secondarySimNumber || undefined) : dev.secondarySimNumber;
    const nextSecDigits = nextSecSim ? nextSecSim.replace(/\D/g, '') : '';
    if (nextSecDigits) {
      if (nextSecDigits === nextPrimaryDigits) {
        return res.status(400).json({ error: 'Secondary SIM number must be different from Primary SIM number.' });
      }
      if (hasSimConflict(nextSecDigits, { deviceId: dev.id, imei: dev.imei })) {
        return res.status(409).json({
          error: `Secondary SIM number ${nextSecSim} is already assigned to another device.`,
        });
      }
    }
    if (b.iccid) {
      const iccidUpper = b.iccid.toUpperCase();
      if (
        state.devices.some((d) => d.id !== dev.id && (d.iccid || '').toUpperCase() === iccidUpper) ||
        state.vehicles.some((v) => (v.attributes?.iccid || '').toUpperCase() === iccidUpper)
      ) {
        return res.status(409).json({ error: `eSIM ICCID ${iccidUpper} is already assigned to another device.` });
      }
    }
    if (b.vtsNumber) {
      const vtsUpper = b.vtsNumber.toUpperCase();
      if (
        state.devices.some((d) => d.id !== dev.id && (d.vtsNumber || '').toUpperCase() === vtsUpper) ||
        state.vehicles.some((v) => (v.vtsNumber || '').toUpperCase() === vtsUpper)
      ) {
        return res.status(409).json({ error: `VTS Serial ${vtsUpper} is already registered on another device.` });
      }
    }

    if (b.tenantId !== undefined) dev.tenantId = b.tenantId;
    dev.protocol = nextProtocol;
    dev.isAis140 = nextIsAis140;
    dev.hasNavic = nextHasNavic;
    dev.sosCount = nextSos;
    if (b.deviceModel !== undefined) dev.deviceModel = b.deviceModel;
    if (b.vtsNumber !== undefined) dev.vtsNumber = b.vtsNumber || undefined;
    if (b.iccid !== undefined) dev.iccid = b.iccid || undefined;
    if (b.simNumber !== undefined) dev.simNumber = b.simNumber;
    if (b.simProvider !== undefined) {
      dev.simProvider = b.simProvider;
      if (b.simApn === undefined) {
        dev.simApn = DEFAULT_APN_BY_PROVIDER[b.simProvider] || dev.simApn;
      }
    }
    if (b.simApn !== undefined) dev.simApn = b.simApn;
    if (nextSecSim) {
      dev.secondarySimNumber = nextSecSim;
      const nextSecProv =
        b.secondarySimProvider ?? dev.secondarySimProvider ?? (dev.simProvider === 'Jio' ? 'Airtel IoT' : 'Jio');
      dev.secondarySimProvider = nextSecProv;
      dev.secondarySimApn =
        b.secondarySimApn !== undefined
          ? b.secondarySimApn || DEFAULT_APN_BY_PROVIDER[nextSecProv] || 'jionet'
          : b.secondarySimProvider !== undefined
            ? DEFAULT_APN_BY_PROVIDER[nextSecProv] || dev.secondarySimApn
            : dev.secondarySimApn || DEFAULT_APN_BY_PROVIDER[nextSecProv] || 'jionet';
    } else if (b.secondarySimNumber === '') {
      dev.secondarySimNumber = undefined;
      dev.secondarySimProvider = undefined;
      dev.secondarySimApn = undefined;
    }
    flushStateSave(state);
    res.json(dev);
  });

  router.delete('/devices/:id', requireAuth, (req, res) => {
    if (!Array.isArray(state.devices)) state.devices = [];
    const dev = state.devices.find((d) => d.id === req.params.id);
    if (!dev) return res.status(404).json({ error: 'Device not found' });
    if (!canAccessTenant(req.auth, dev.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this device.' });
    }
    if (dev.status === 'ASSIGNED') {
      return res.status(409).json({ error: 'Cannot delete a device currently assigned to a vehicle.' });
    }
    state.devices = state.devices.filter((d) => d.id !== dev.id);
    flushStateSave(state);
    res.json({ ok: true });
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
    const hasValidFix =
      Number.isFinite(v.telemetry.lat) &&
      Number.isFinite(v.telemetry.lng) &&
      !(Math.abs(v.telemetry.lat) < 0.0001 && Math.abs(v.telemetry.lng) < 0.0001);
    if (hasValidFix) {
      const visibleFences = state.geofences.filter((g) => g.tenantId === v.tenantId || g.isPublic);
      const visiblePois = state.pois.filter((p) => p.tenantId === v.tenantId);
      v.telemetry.geofenceRelative = buildGeofenceRelativeLabel(
        { lat: v.telemetry.lat, lng: v.telemetry.lng },
        visibleFences,
        visiblePois
      ).label;
    }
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

    if (lock) {
      const hasValidCoords =
        Number.isFinite(v.telemetry.lat) &&
        Number.isFinite(v.telemetry.lng) &&
        !(Math.abs(v.telemetry.lat) < 0.0001 && Math.abs(v.telemetry.lng) < 0.0001);
      const fixRefIso = v.lastFixAt || v.telemetry.recordedAt || v.lastUpdate;
      const fixAgeSec = Math.max(0, Math.round((Date.now() - new Date(fixRefIso).getTime()) / 1000));
      if (!hasValidCoords) {
        const log = {
          id: `cmd-${crypto.randomUUID().slice(0, 12)}`,
          vehicleId: v.id,
          regNumber: v.regNumber,
          command: 'ENGINE_STOP',
          channel: 'GPRS' as const,
          status: 'REJECTED' as const,
          detail: 'Safety Block: Vehicle has no valid GPS lock yet (cannot confirm vehicle is stationary).',
          createdAt: new Date().toISOString(),
        };
        state.commandLogs.unshift(log);
        if (state.commandLogs.length > 500) state.commandLogs.length = 500;
        flushStateSave(state);
        return res.status(409).json({ error: log.detail, log });
      }
      if (fixAgeSec > 120) {
        const log = {
          id: `cmd-${crypto.randomUUID().slice(0, 12)}`,
          vehicleId: v.id,
          regNumber: v.regNumber,
          command: 'ENGINE_STOP',
          channel: 'GPRS' as const,
          status: 'REJECTED' as const,
          detail: `Safety Block: Last GPS fix is ${fixAgeSec}s old (>120s). Wait for a fresh stationary fix before cutting engine.`,
          createdAt: new Date().toISOString(),
        };
        state.commandLogs.unshift(log);
        if (state.commandLogs.length > 500) state.commandLogs.length = 500;
        flushStateSave(state);
        return res.status(409).json({ error: log.detail, log });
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
    flushStateSave(state);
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
    flushStateSave(state);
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
      return res.send(renderShareMapHtml(v, link.expiresAt, link.token));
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
      ? v.playbackHistory.filter((p) => getIstDateKey(p.recordedAt) === dateFilter)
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
    if (Math.abs(center.lat) < 0.0001 && Math.abs(center.lng) < 0.0001) {
      return res.status(400).json({ error: 'Valid non-zero latitude and longitude coordinates are required.' });
    }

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
    flushStateSave(state);
    const scopedVehs = state.vehicles.filter((v) => allowed.has(v.tenantId));
    const insideRegs = scopedVehs
      .filter(
        (v) =>
          Number.isFinite(v.telemetry.lat) &&
          Number.isFinite(v.telemetry.lng) &&
          !(Math.abs(v.telemetry.lat) < 0.0001 && Math.abs(v.telemetry.lng) < 0.0001) &&
          isInsideGeofence({ lat: v.telemetry.lat, lng: v.telemetry.lng }, fence)
      )
      .map((v) => v.regNumber);
    res.status(201).json({ ...fence, insideVehicleCount: insideRegs.length, insideVehicleRegs: insideRegs });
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
    const nextCenter =
      nextShape !== 'CIRCLE' && nextPoints.length > 0
        ? {
            lat: nextPoints.reduce((s, p) => s + p.lat, 0) / nextPoints.length,
            lng: nextPoints.reduce((s, p) => s + p.lng, 0) / nextPoints.length,
          }
        : b.center ?? gf.center;
    if (Math.abs(nextCenter.lat) < 0.0001 && Math.abs(nextCenter.lng) < 0.0001) {
      return res.status(400).json({ error: 'Valid non-zero latitude and longitude coordinates are required.' });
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
    gf.center = nextCenter;
    if (b.toleranceM !== undefined) gf.toleranceM = b.toleranceM;
    if (b.speedLimitKmph !== undefined) gf.speedLimitKmph = b.speedLimitKmph === null ? undefined : b.speedLimitKmph;
    if (b.transitTimeDays !== undefined) gf.transitTimeDays = b.transitTimeDays;
    if (b.isPublic !== undefined) gf.isPublic = b.isPublic;
    if (b.color !== undefined) gf.color = b.color;
    if (b.address !== undefined) gf.address = b.address;
    flushStateSave(state);
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const scopedVehs = state.vehicles.filter((v) => allowed.has(v.tenantId));
    const insideRegs = scopedVehs
      .filter(
        (v) =>
          Number.isFinite(v.telemetry.lat) &&
          Number.isFinite(v.telemetry.lng) &&
          !(Math.abs(v.telemetry.lat) < 0.0001 && Math.abs(v.telemetry.lng) < 0.0001) &&
          isInsideGeofence({ lat: v.telemetry.lat, lng: v.telemetry.lng }, gf)
      )
      .map((v) => v.regNumber);
    res.json({ ...gf, assignedVehicleCount: scopedVehs.length, insideVehicleCount: insideRegs.length, insideVehicleRegs: insideRegs });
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
      (p) =>
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lng) &&
        Math.abs(p.lat) <= 90 &&
        Math.abs(p.lng) <= 180 &&
        !(Math.abs(p.lat) < 0.0001 && Math.abs(p.lng) < 0.0001)
    );
    if (points.length < 3 || points.length > 500) {
      return res.status(400).json({ error: 'Valid KML <coordinates> with 3–500 bounded points required.' });
    }
    const center = {
      lat: points.reduce((s, p) => s + p.lat, 0) / points.length,
      lng: points.reduce((s, p) => s + p.lng, 0) / points.length,
    };
    if (Math.abs(center.lat) < 0.0001 && Math.abs(center.lng) < 0.0001) {
      return res.status(400).json({ error: 'Valid non-zero KML polygon coordinates are required.' });
    }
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
    flushStateSave(state);
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const scopedVehs = state.vehicles.filter((v) => allowed.has(v.tenantId));
    const insideRegs = scopedVehs
      .filter((v) => isInsideGeofence({ lat: v.telemetry.lat, lng: v.telemetry.lng }, fence))
      .map((v) => v.regNumber);
    res.status(201).json({ ...fence, assignedVehicleCount: scopedVehs.length, insideVehicleCount: insideRegs.length, insideVehicleRegs: insideRegs });
  });

  router.delete('/geofences/:id', requireAuth, (req, res) => {
    const gf = state.geofences.find((g) => g.id === req.params.id);
    if (!gf) return res.status(404).json({ error: 'Geofence not found' });
    if (!canAccessTenant(req.auth, gf.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this geofence.' });
    }
    state.geofences = state.geofences.filter((g) => g.id !== req.params.id);
    flushStateSave(state);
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
    if (Math.abs(b.lat) < 0.0001 && Math.abs(b.lng) < 0.0001) {
      return res.status(400).json({ error: 'Valid non-zero latitude and longitude coordinates are required.' });
    }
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
    flushStateSave(state);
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
    const nextLat = parsed.data.lat ?? poi.lat;
    const nextLng = parsed.data.lng ?? poi.lng;
    if (Math.abs(nextLat) < 0.0001 && Math.abs(nextLng) < 0.0001) {
      return res.status(400).json({ error: 'Valid non-zero latitude and longitude coordinates are required.' });
    }
    Object.assign(poi, parsed.data);
    flushStateSave(state);
    res.json(poi);
  });

  router.delete('/pois/:id', requireAuth, (req, res) => {
    const poi = state.pois.find((p) => p.id === req.params.id);
    if (!poi) return res.status(404).json({ error: 'POI not found' });
    if (!canAccessTenant(req.auth, poi.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this POI.' });
    }
    state.pois = state.pois.filter((p) => p.id !== req.params.id);
    flushStateSave(state);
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
    if (to.status === 'SUSPENDED') {
      return res.status(409).json({ error: `Cannot transfer coins to suspended account "${to.name}". Activate it first.` });
    }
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
    const enrichedFrom = enrichTenantsWithLiveStats([from], state.tenants, state.vehicles)[0];
    const enrichedTo = enrichTenantsWithLiveStats([to], state.tenants, state.vehicles)[0];
    res.status(201).json({ ok: true, from: enrichedFrom, to: enrichedTo, tx: txOut, txIn });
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
    const auths = req.auth?.authorities || [];
    const canBill =
      auths.includes('ALL_AUTHORITIES') ||
      auths.includes('COIN_BANKING_AUTHORITY') ||
      auths.includes('SUPPORT_BILLING_AUTHORITY');
    if (!canBill) {
      return res.status(403).json({ error: 'Missing required billing authority to generate invoices.' });
    }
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
    if ((b.status === 'PAID' || b.status === 'PARTIAL') && b.paymentMode === 'PENDING') {
      return res.status(400).json({ error: `Select a payment mode (UPI, NEFT, Card, or Cash) for ${b.status} invoices.` });
    }
    const resolvedMode = b.status === 'PENDING' ? ('PENDING' as const) : b.paymentMode;
    const subtotalInr = Number(b.subtotalInr.toFixed(2));
    const gstInr = Number(((subtotalInr * b.gstPct) / 100).toFixed(2));
    const totalInr = Number((subtotalInr + gstInr).toFixed(2));

    const year = new Date().getUTCFullYear();
    let invoiceNumber = `VT-${year}-${crypto.randomInt(1000, 9999)}`;
    for (let attempt = 0; attempt < 20 && state.invoices.some((x) => x.invoiceNumber === invoiceNumber); attempt++) {
      invoiceNumber = `VT-${year}-${crypto.randomInt(1000, 9999)}`;
    }
    const matchedTenant = state.tenants.find(
      (t) => (b.tenantId && t.id === b.tenantId) || t.name.toLowerCase() === b.tenantName.toLowerCase()
    );
    const inv = {
      id: `inv-${crypto.randomUUID().slice(0, 8)}`,
      invoiceNumber,
      tenantId: ownerTenantId,
      tenantName: b.tenantName,
      targetType: b.targetType,
      targetRef: b.targetRef,
      subtotalInr,
      gstPct: b.gstPct,
      gstInr,
      totalInr,
      gstMode: b.gstMode,
      buyerGstin: b.buyerGstin || matchedTenant?.gstin || undefined,
      paymentMode: resolvedMode,
      status: b.status,
      dueDate: b.dueDate || getIstDateKey(new Date(Date.now() + 7 * 86400 * 1000).toISOString()),
      createdAt: new Date().toISOString(),
    };
    state.invoices.unshift(inv);
    flushStateSave(state);
    res.status(201).json(inv);
  });

  router.patch('/invoices/:id', requireAuth, (req, res) => {
    const auths = req.auth?.authorities || [];
    const canBill =
      auths.includes('ALL_AUTHORITIES') ||
      auths.includes('COIN_BANKING_AUTHORITY') ||
      auths.includes('SUPPORT_BILLING_AUTHORITY');
    if (!canBill) {
      return res.status(403).json({ error: 'Missing required billing authority to update invoices.' });
    }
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
    if (inv.status === 'PENDING') {
      inv.paymentMode = 'PENDING';
    } else if (parsed.data.paymentMode && parsed.data.paymentMode !== 'PENDING') {
      inv.paymentMode = parsed.data.paymentMode;
    } else if (inv.paymentMode === 'PENDING') {
      inv.paymentMode = 'RAZORPAY_UPI';
    }
    flushStateSave(state);
    res.json(inv);
  });

  router.delete('/invoices/:id', requireAuth, (req, res) => {
    const auths = req.auth?.authorities || [];
    const canBill =
      auths.includes('ALL_AUTHORITIES') ||
      auths.includes('COIN_BANKING_AUTHORITY') ||
      auths.includes('SUPPORT_BILLING_AUTHORITY');
    if (!canBill) {
      return res.status(403).json({ error: 'Missing required billing authority to delete invoices.' });
    }
    const inv = state.invoices.find((i) => i.id === req.params.id);
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });
    if (!canAccessTenant(req.auth, inv.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this invoice.' });
    }
    if (inv.status === 'PAID') {
      return res.status(409).json({
        error: `Paid invoice ${inv.invoiceNumber} cannot be deleted for GST audit compliance. Mark it unpaid first if issued in error.`,
      });
    }
    state.invoices = state.invoices.filter((i) => i.id !== inv.id);
    flushStateSave(state);
    res.json({ ok: true });
  });

  // ---------------- Multi-Tier Tenants (Resellers, Dealers, Clients) ----------------
  router.get('/tenants', requireAuth, (req, res) => {
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const scoped = state.tenants.filter((t) => allowed.has(t.id));
    res.json({ tenants: enrichTenantsWithLiveStats(scoped, state.tenants, state.vehicles) });
  });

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
    if (b.subscriptionExtendDate && b.subscriptionExtendDate < b.subscriptionDueDate) {
      return res.status(400).json({ error: 'Subscription extend date cannot be earlier than due date.' });
    }
    const loginEmail = (b.email || (b.username.includes('@') ? b.username : `${b.username}@vandetrack.local`)).toLowerCase();
    if (state.users.some((u) => u.email.toLowerCase() === loginEmail)) {
      return res.status(409).json({ error: `Account with login "${loginEmail}" already exists.` });
    }
    if (state.tenants.some((t) => (t.username || '').toLowerCase() === b.username.toLowerCase())) {
      return res.status(409).json({ error: `Transporter username "${b.username}" already exists.` });
    }

    let parentId: string | null = req.auth!.tenantId || state.tenants[0]?.id || null;
    if (b.parentId) {
      const parentObj = state.tenants.find((t) => t.id === b.parentId);
      if (!parentObj) {
        return res.status(404).json({ error: 'Selected parent organization not found.' });
      }
      if (!canAccessTenant(req.auth, parentObj.id, state.tenants)) {
        return res.status(403).json({ error: 'Access denied for selected parent organization.' });
      }
      parentId = parentObj.id;
    }

    const nowIso = new Date().toISOString();
    const tenantId = `t-${crypto.randomUUID().slice(0, 8)}`;
    const cleanPhone = b.phone ? normalizeIndianPhone(b.phone) || '' : '';
    const baseDomainSlug = b.username.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '') || tenantId;
    let resolvedDomain =
      b.customDomain && b.customDomain.trim().length > 0
        ? b.customDomain.trim().toLowerCase()
        : `${baseDomainSlug}.vandetrack.com`;
    if (state.tenants.some((t) => t.customDomain.toLowerCase() === resolvedDomain)) {
      if (b.customDomain && b.customDomain.trim().length > 0) {
        return res.status(409).json({ error: `Custom domain "${resolvedDomain}" is already in use.` });
      }
      resolvedDomain = `${baseDomainSlug}-${tenantId.slice(-4)}.vandetrack.com`;
    }
    const tenant = {
      id: tenantId,
      parentId,
      name: b.companyName,
      type: b.type,
      customDomain: resolvedDomain,
      gstin: b.gstin || undefined,
      city: b.city || '',
      state: b.state || '',
      phone: cleanPhone,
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
    const assignedRoleId =
      b.type === 'MASTER_RESELLER' || b.type === 'DEALER' || b.type === 'RESELLER' || b.type === 'SUB_DEALER'
        ? 'role-dealer'
        : b.type === 'PERSONAL'
          ? 'role-personal'
          : 'role-fleet';
    const roleDef = state.roles.find((r) => r.id === assignedRoleId);
    const defaultRoleAuths =
      roleDef && roleDef.authorities.length > 0
        ? roleDef.authorities.filter((a) => a !== 'ALL_AUTHORITIES')
        : ['USER_VEHICLE_LOCK_AUTHORITY', 'PARKED_SCHEDULAR_AUTHORITY', 'WEB_NOTIFICATIONS_AUTHORITY'];
    // Non-root callers can only grant authorities they themselves hold (zero privilege escalation!)
    const callerAuths = new Set(req.auth?.authorities || []);
    const isRootCaller = callerAuths.has('ALL_AUTHORITIES');
    const knownCodes = new Set(AUTHORITY_CATALOG.map((c) => c.code));
    const sourceAuths = b.authorities && b.authorities.length > 0 ? b.authorities : defaultRoleAuths;
    const requestedAuths = sourceAuths.filter(
      (a) => a !== 'ALL_AUTHORITIES' && knownCodes.has(a) && (isRootCaller || callerAuths.has(a))
    );
    const user = {
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      tenantId,
      email: loginEmail,
      name: b.contactName || b.companyName,
      roleId: assignedRoleId,
      authorities: requestedAuths,
      passwordHash: hashSecret(b.password),
      safetyPinHash: hashSecret(config.defaultSafetyPin),
      createdAt: nowIso,
    };
    state.tenants.push(tenant);
    state.users.push(user);
    flushStateSave(state);
    const enrichedTenant = enrichTenantsWithLiveStats([tenant], state.tenants, state.vehicles)[0];
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const rolesLive = enrichRolesWithLiveUsers(
      state.roles,
      state.users.filter((u) => allowed.has(u.tenantId))
    );
    res.status(201).json({ tenant: enrichedTenant, user: getSafeUser(user), roles: rolesLive });
  });

  router.patch('/tenants/:id', requireAuth, (req, res) => {
    const auths = req.auth?.authorities || [];
    const canEdit =
      auths.includes('ALL_AUTHORITIES') ||
      auths.includes('COIN_BANKING_AUTHORITY') ||
      auths.includes('SUPPORT_BILLING_AUTHORITY');
    if (!canEdit) {
      return res.status(403).json({ error: 'You do not have permission to edit organizations.' });
    }
    const t = state.tenants.find((x) => x.id === req.params.id);
    if (!t) return res.status(404).json({ error: 'Organization not found.' });
    if (!canAccessTenant(req.auth, t.id, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this organization.' });
    }
    const parsed = UpdateTenantSchema.safeParse({
      ...req.body,
      dataRestrictionDays:
        req.body?.dataRestrictionDays !== undefined ? Number(req.body.dataRestrictionDays) : undefined,
      nearestPoiRadiusM:
        req.body?.nearestPoiRadiusM !== undefined ? Number(req.body.nearestPoiRadiusM) : undefined,
      minAddressDistanceM:
        req.body?.minAddressDistanceM !== undefined ? Number(req.body.minAddressDistanceM) : undefined,
    });
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid organization update.' });
    }
    const b = parsed.data;
    const isRootTenant = t.id === 't-root' || t.type === 'SUPER_ADMIN';
    if (isRootTenant && b.status === 'SUSPENDED') {
      return res.status(400).json({ error: 'Root Super Admin organization cannot be suspended.' });
    }
    if (isRootTenant && b.type && b.type !== 'SUPER_ADMIN') {
      return res.status(400).json({ error: 'Root organization type cannot be changed from SUPER_ADMIN.' });
    }
    if (!isRootTenant && b.type === 'SUPER_ADMIN') {
      return res.status(400).json({ error: 'Only the root organization may hold SUPER_ADMIN type.' });
    }
    if (b.parentId !== undefined) {
      if (isRootTenant && b.parentId !== null) {
        return res.status(400).json({ error: 'Root organization cannot be placed under a parent.' });
      }
      if (b.parentId) {
        const parentObj = state.tenants.find((x) => x.id === b.parentId);
        if (!parentObj) return res.status(404).json({ error: 'Parent organization not found.' });
        if (!canAccessTenant(req.auth, parentObj.id, state.tenants)) {
          return res.status(403).json({ error: 'Access denied for selected parent organization.' });
        }
        if (wouldCreateTenantCycle(t.id, parentObj.id, state.tenants)) {
          return res.status(400).json({ error: 'Invalid hierarchy: an organization cannot report to itself or its descendant.' });
        }
        t.parentId = parentObj.id;
      }
    }
    const nextStart = b.subscriptionStartDate ?? t.subscriptionStartDate;
    const nextDue = b.subscriptionDueDate ?? t.subscriptionDueDate;
    if (nextStart && nextDue && nextDue < nextStart) {
      return res.status(400).json({ error: 'Subscription due date cannot be earlier than start date.' });
    }

    if (b.name !== undefined) t.name = b.name;
    if (b.type !== undefined) t.type = b.type;
    if (b.customDomain !== undefined) t.customDomain = b.customDomain.toLowerCase();
    if (b.gstin !== undefined) t.gstin = b.gstin || undefined;
    if (b.city !== undefined) t.city = b.city;
    if (b.state !== undefined) t.state = b.state;
    if (b.phone !== undefined) t.phone = b.phone ? normalizeIndianPhone(b.phone) || '' : '';
    if (b.email !== undefined) t.email = b.email.toLowerCase();
    if (b.dataRestrictionDays !== undefined) t.dataRestrictionDays = b.dataRestrictionDays;
    if (b.nearestPoiRadiusM !== undefined) t.nearestPoiRadiusM = b.nearestPoiRadiusM;
    if (b.minAddressDistanceM !== undefined) t.minAddressDistanceM = b.minAddressDistanceM;
    if (b.status !== undefined) t.status = b.status;
    if (b.subscriptionStartDate !== undefined) t.subscriptionStartDate = b.subscriptionStartDate;
    if (b.subscriptionDueDate !== undefined) t.subscriptionDueDate = b.subscriptionDueDate;

    flushStateSave(state);
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const scoped = state.tenants.filter((x) => allowed.has(x.id));
    const enrichedAll = enrichTenantsWithLiveStats(scoped, state.tenants, state.vehicles);
    const enriched = enrichedAll.find((x) => x.id === t.id) || t;
    res.json({ tenant: enriched, tenants: enrichedAll });
  });

  router.delete('/tenants/:id', requireAuth, (req, res) => {
    const auths = req.auth?.authorities || [];
    const canDelete = auths.includes('ALL_AUTHORITIES') || auths.includes('SUPPORT_BILLING_AUTHORITY');
    if (!canDelete) {
      return res.status(403).json({ error: 'You do not have permission to delete organizations.' });
    }
    const t = state.tenants.find((x) => x.id === req.params.id);
    if (!t) return res.status(404).json({ error: 'Organization not found.' });
    if (!canAccessTenant(req.auth, t.id, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this organization.' });
    }
    if (t.id === 't-root' || t.type === 'SUPER_ADMIN') {
      return res.status(409).json({ error: 'Root Super Admin organization cannot be deleted.' });
    }
    if (t.id === req.auth?.tenantId) {
      return res.status(409).json({ error: 'You cannot delete your own active organization.' });
    }
    const childCount = state.tenants.filter((c) => c.parentId === t.id).length;
    if (childCount > 0) {
      return res.status(409).json({
        error: `Cannot delete "${t.name}" while ${childCount} child organization(s) report to it. Reassign or remove them first.`,
      });
    }
    const vehCount = state.vehicles.filter((v) => v.tenantId === t.id).length;
    if (vehCount > 0) {
      return res.status(409).json({
        error: `Cannot delete "${t.name}" while ${vehCount} vehicle(s) are assigned to it. Transfer or remove vehicles first.`,
      });
    }
    state.tenants = state.tenants.filter((x) => x.id !== t.id);
    state.users = state.users.filter((u) => u.tenantId !== t.id);
    flushStateSave(state);
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const scoped = state.tenants.filter((x) => allowed.has(x.id));
    res.json({
      ok: true,
      tenants: enrichTenantsWithLiveStats(scoped, state.tenants, state.vehicles),
      roles: enrichRolesWithLiveUsers(
        state.roles,
        state.users.filter((u) => allowed.has(u.tenantId))
      ),
    });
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
      technicianPhone: b.technicianPhone ? normalizeIndianPhone(b.technicianPhone) || '' : '',
      jobType: b.jobType,
      status: 'PENDING' as const,
      notes: b.notes || '',
      city: b.city || '',
      scheduledAt: b.scheduledAt || getIstDateKey(),
    };
    state.jobSheets.unshift(job);
    flushStateSave(state);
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
    const upd = parsed.data;
    Object.assign(job, {
      ...upd,
      ...(upd.technicianPhone !== undefined
        ? { technicianPhone: upd.technicianPhone ? normalizeIndianPhone(upd.technicianPhone) || '' : '' }
        : {}),
    });
    flushStateSave(state);
    res.json(job);
  });

  router.delete('/jobsheets/:id', requireAuth, (req, res) => {
    const job = state.jobSheets.find((j) => j.id === req.params.id);
    if (!job) return res.status(404).json({ error: 'JobSheet not found' });
    if (!canAccessTenant(req.auth, job.tenantId, state.tenants)) {
      return res.status(403).json({ error: 'Access denied for this JobSheet.' });
    }
    state.jobSheets = state.jobSheets.filter((j) => j.id !== req.params.id);
    flushStateSave(state);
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
    const yr = new Date().getUTCFullYear();
    let certificateNo = `VT-AIS140-${yr}-${crypto.randomInt(10000, 99999)}`;
    for (let k = 0; k < 20 && state.fitmentCertificates.some((c) => c.certificateNo === certificateNo); k++) {
      certificateNo = `VT-AIS140-${yr}-${crypto.randomInt(10000, 99999)}`;
    }
    const cert = {
      id: `fc-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: matchedVeh?.tenantId || req.auth!.tenantId || 't-root',
      certificateNo,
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
    flushStateSave(state);
    res.status(201).json(cert);
  });

  router.delete('/fitment-certs/:id', requireAuth, (req, res) => {
    const cert = state.fitmentCertificates.find((c) => c.id === req.params.id);
    if (!cert) return res.status(404).json({ error: 'Fitment certificate not found' });
    const isRoot = (req.auth?.authorities || []).includes('ALL_AUTHORITIES');
    if (cert.tenantId ? !canAccessTenant(req.auth, cert.tenantId, state.tenants) : !isRoot) {
      return res.status(403).json({ error: 'Access denied for this certificate.' });
    }
    state.fitmentCertificates = state.fitmentCertificates.filter((c) => c.id !== cert.id);
    flushStateSave(state);
    res.json({ ok: true });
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
    let ticketNo = `TKT-${crypto.randomInt(3000, 9999)}`;
    for (let k = 0; k < 20 && state.tickets.some((t) => t.ticketNo === ticketNo); k++) {
      ticketNo = `TKT-${crypto.randomInt(3000, 9999)}`;
    }
    const tkt = {
      id: `tkt-${crypto.randomUUID().slice(0, 8)}`,
      tenantId: ownerTenantId,
      ticketNo,
      tenantName: ownerName,
      vehicleReg: b.vehicleReg ? b.vehicleReg.toUpperCase() : undefined,
      ticketType: b.ticketType,
      subject: b.subject,
      status: 'OPEN' as const,
      slaDueAt: getIstDateKey(new Date(Date.now() + 86400 * 1000).toISOString()),
      createdAt: new Date().toISOString(),
    };
    state.tickets.unshift(tkt);
    flushStateSave(state);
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
    flushStateSave(state);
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
    flushStateSave(state);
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
    flushStateSave(state);
    io.emit('announcement:new', ann);
    res.status(201).json(ann);
  });

  router.delete('/announcements/:id', requireAuth, requireAuthority('SUPPORT_BILLING_AUTHORITY'), (req, res) => {
    const before = state.announcements.length;
    state.announcements = state.announcements.filter((a) => a.id !== req.params.id);
    if (state.announcements.length === before) return res.status(404).json({ error: 'Announcement not found' });
    flushStateSave(state);
    res.json({ ok: true });
  });

  // ---------------- RBAC Roles, Permissions Matrix & User Role Assignment ----------------
  router.get('/roles', requireAuth, (req, res) => {
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const scopedUsers = state.users.filter((u) => allowed.has(u.tenantId));
    res.json({
      roles: enrichRolesWithLiveUsers(state.roles, scopedUsers),
      authorityCatalog: AUTHORITY_CATALOG,
    });
  });

  router.post('/roles', requireAuth, requireAuthority('ALL_AUTHORITIES'), (req, res) => {
    const parsed = CreateRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid role payload.' });
    }
    const b = parsed.data;
    if (state.roles.some((r) => r.name.toLowerCase() === b.name.toLowerCase())) {
      return res.status(409).json({ error: `Role "${b.name}" already exists.` });
    }
    const unknownAuths = b.authorities.filter((a) => !VALID_AUTHORITY_CODES.has(a));
    if (unknownAuths.length > 0) {
      return res.status(400).json({ error: `Unknown authority code(s): ${unknownAuths.join(', ')}` });
    }
    const cleanAuths = Array.from(new Set(b.authorities));
    if (b.scope !== 'ADMIN' && cleanAuths.includes('ALL_AUTHORITIES')) {
      return res.status(400).json({ error: 'ALL_AUTHORITIES can only be assigned to ADMIN scope roles.' });
    }
    const role = {
      id: `role-${crypto.randomUUID().slice(0, 8)}`,
      name: b.name,
      scope: b.scope,
      description: b.description || '',
      isSystem: false,
      userCount: 0,
      authorities: cleanAuths,
    };
    state.roles.push(role);
    flushStateSave(state);
    res.status(201).json(role);
  });

  router.patch('/roles/:id', requireAuth, requireAuthority('ALL_AUTHORITIES'), (req, res) => {
    const role = state.roles.find((r) => r.id === req.params.id);
    if (!role) return res.status(404).json({ error: 'Role not found.' });
    const parsed = UpdateRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid role update.' });
    }
    const b = parsed.data;
    if (b.name && b.name.toLowerCase() !== role.name.toLowerCase()) {
      if (state.roles.some((r) => r.id !== role.id && r.name.toLowerCase() === b.name!.toLowerCase())) {
        return res.status(409).json({ error: `Role "${b.name}" already exists.` });
      }
      role.name = b.name;
    }
    if (b.scope) {
      if (role.id === 'role-admin' && b.scope !== 'ADMIN') {
        return res.status(400).json({ error: 'Super Admin role scope cannot be changed from ADMIN.' });
      }
      role.scope = b.scope;
    }
    if (b.description !== undefined) {
      role.description = b.description;
    }
    if (b.authorities) {
      const unknownAuths = b.authorities.filter((a) => !VALID_AUTHORITY_CODES.has(a));
      if (unknownAuths.length > 0) {
        return res.status(400).json({ error: `Unknown authority code(s): ${unknownAuths.join(', ')}` });
      }
      const cleanAuths = Array.from(new Set(b.authorities));
      if (role.id === 'role-admin' && !cleanAuths.includes('ALL_AUTHORITIES')) {
        return res.status(400).json({ error: 'Super Admin must retain ALL_AUTHORITIES to prevent platform lockout.' });
      }
      if (role.scope !== 'ADMIN' && cleanAuths.includes('ALL_AUTHORITIES')) {
        return res.status(400).json({ error: 'ALL_AUTHORITIES can only be granted to ADMIN scope roles.' });
      }
      role.authorities = cleanAuths;
      // Immediately synchronize live authorities on every user currently assigned to this role!
      for (const u of state.users) {
        if (u.roleId === role.id) {
          u.authorities = [...cleanAuths];
        }
      }
    }
    flushStateSave(state);
    const liveRole = enrichRolesWithLiveUsers([role], state.users)[0];
    res.json({ role: liveRole, syncedUsers: liveRole.userCount });
  });

  router.delete('/roles/:id', requireAuth, requireAuthority('ALL_AUTHORITIES'), (req, res) => {
    const role = state.roles.find((r) => r.id === req.params.id);
    if (!role) return res.status(404).json({ error: 'Role not found.' });
    if (role.isSystem || SYSTEM_ROLE_IDS.has(role.id)) {
      return res.status(409).json({ error: `System role "${role.name}" cannot be deleted.` });
    }
    const assignedCount = state.users.filter((u) => u.roleId === role.id).length;
    if (assignedCount > 0) {
      return res.status(409).json({
        error: `Cannot delete "${role.name}" while ${assignedCount} user(s) are assigned. Reassign them first.`,
      });
    }
    state.roles = state.roles.filter((r) => r.id !== role.id);
    flushStateSave(state);
    res.json({ ok: true });
  });

  router.get('/users', requireAuth, (req, res) => {
    const allowed = getAccessibleTenantIds(req.auth, state.tenants);
    const list = state.users.filter((u) => allowed.has(u.tenantId)).map(getSafeUser);
    res.json({ users: list });
  });

  router.patch('/users/:id/role', requireAuth, requireAuthority('ALL_AUTHORITIES'), (req, res) => {
    const user = state.users.find((u) => u.id === req.params.id);
    if (!user) return res.status(404).json({ error: 'User account not found.' });
    const parsed = AssignUserRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid role assignment.' });
    }
    const targetRole = state.roles.find((r) => r.id === parsed.data.roleId);
    if (!targetRole) return res.status(404).json({ error: 'Target role not found.' });

    const isCurrentlySuperAdmin = user.roleId === 'role-admin' || user.authorities.includes('ALL_AUTHORITIES');
    const willBeSuperAdmin = targetRole.id === 'role-admin' || targetRole.authorities.includes('ALL_AUTHORITIES');
    if (isCurrentlySuperAdmin && !willBeSuperAdmin) {
      const otherAdmins = state.users.filter(
        (u) => u.id !== user.id && (u.roleId === 'role-admin' || u.authorities.includes('ALL_AUTHORITIES'))
      );
      if (otherAdmins.length === 0) {
        return res.status(409).json({ error: 'Cannot demote the last remaining Super Admin account.' });
      }
    }

    user.roleId = targetRole.id;
    user.authorities = [...targetRole.authorities];
    flushStateSave(state);
    res.json({
      user: getSafeUser(user),
      roles: enrichRolesWithLiveUsers(state.roles, state.users),
    });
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
      phone: normalizeIndianPhone(b.phone) || b.phone,
      city: b.city || '',
      vehicleCount: b.vehicleCount,
      stage: 'NEW' as const,
      nextFollowup: b.nextFollowup || getIstDateKey(new Date(Date.now() + 86400 * 1000).toISOString()),
      notes: b.notes || '',
    };
    state.enquiries.unshift(enq);
    flushStateSave(state);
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
    flushStateSave(state);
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
    flushStateSave(state);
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
      deviceModel: protocol === 'AIS140' ? 'VandeTrack VT-140 (AIS-140)' : protocol === 'TELTONIKA' ? 'Teltonika FMB120' : protocol === 'TK103' ? 'Coban TK103' : 'Concox GT06N',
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
    flushStateSave(state);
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
