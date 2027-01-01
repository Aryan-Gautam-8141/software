import type { Server as SocketServer } from 'socket.io';
import { config } from '../config.js';
import { state } from '../store/db.js';
import { persistAlertPg, persistPositionPg } from '../store/pgRepository.js';
import { scheduleSaveState } from '../store/repository.js';
import type { TelemetryPoint, Vehicle } from '../types.js';
import { evaluateAlertRulesForVehicle } from './alerts.js';
import { bearingDegrees, buildGeofenceRelativeLabel, haversineMeters, isInsideGeofence } from './geo.js';
import { fanOutOutboundWebhooks } from './integrations.js';
import { applyTelemetryKpis, DEFAULT_OVERSPEED_LIMIT_KMPH, getIstDateKey } from './kpiMath.js';
import { dispatchAlertChannels } from './notifications.js';
import { emitToTenant } from './socketRooms.js';
import { forwardAis140DualIp } from './traccar.js';

export type TelemetrySource = 'HARDWARE' | 'TRACCAR' | 'SIMULATOR' | 'TEST';

export interface TelemetryInput {
  imei: string;
  source: TelemetrySource;
  protocol?: 'AIS140' | 'GT06' | 'TELTONIKA' | 'TK103';
  remoteIp?: string;
  lat: number;
  lng: number;
  speedKmph?: number;
  heading?: number;
  ignition?: boolean;
  acOn?: boolean;
  doorOpen?: boolean;
  charging?: boolean;
  satellites?: number;
  externalVoltage?: number;
  batteryPct?: number;
  fuelLiters?: number;
  tempC?: number;
  socPct?: number;
  recordedAt?: string;
  /** Used strictly by SIMULATOR when moving faster than wall-clock to keep speed=d/t physically exact */
  elapsedSecOverride?: number;
  isHistory?: boolean;
  sos?: boolean;
  powerCut?: boolean;
  tamper?: boolean;
  rawPayload?: unknown;
}

export interface IngestResult {
  accepted: boolean;
  reason?: string;
  vehicle?: Vehicle;
  isHistory?: boolean;
  alertsCreated?: number;
}

const MAX_TELEPORT_SPEED_KMPH = 250;
const MAX_PLAYBACK_POINTS = 120;

const prevInsidePoisMap = new Map<string, Set<string>>();
let poiVisitsIstDate = '';

export function resetPipelineCountersForTests() {
  prevInsidePoisMap.clear();
  poiVisitsIstDate = '';
}

export function recordUnregisteredDevice(input: TelemetryInput) {
  const nowIso = new Date().toISOString();
  const list = state.unregisteredDevices;
  const existing = list.find((d) => d.imei === input.imei);
  if (existing) {
    existing.packetCount += 1;
    existing.lastSeenAt = nowIso;
    if (input.remoteIp) existing.remoteIp = input.remoteIp;
    if (Number.isFinite(input.lat) && Number.isFinite(input.lng) && !(input.lat === 0 && input.lng === 0)) {
      existing.lastLat = input.lat;
      existing.lastLng = input.lng;
    }
    if (typeof input.speedKmph === 'number') existing.lastSpeedKmph = input.speedKmph;
  } else {
    list.unshift({
      imei: input.imei,
      protocol: input.protocol || 'AIS140',
      remoteIp: input.remoteIp || 'unknown',
      packetCount: 1,
      lastLat: input.lat !== 0 ? input.lat : undefined,
      lastLng: input.lng !== 0 ? input.lng : undefined,
      lastSpeedKmph: input.speedKmph,
      firstSeenAt: nowIso,
      lastSeenAt: nowIso,
    });
    if (list.length > 50) list.pop();
  }
  scheduleSaveState(state);
}

/**
 * Single unified telemetry ingestion pipeline used by:
 *   - Direct TCP listeners (AIS-140 + GT06)
 *   - Traccar webhooks
 *   - Optional Highway Simulator (OFF by default)
 */
export function ingestTelemetry(io: SocketServer, input: TelemetryInput): IngestResult {
  // 1. Validate coordinates strictly
  if (!Number.isFinite(input.lat) || !Number.isFinite(input.lng)) {
    return { accepted: false, reason: 'invalid_coordinates' };
  }
  if (Math.abs(input.lat) > 90 || Math.abs(input.lng) > 180) {
    return { accepted: false, reason: 'out_of_bounds_coordinates' };
  }
  if (Math.abs(input.lat) < 0.0001 && Math.abs(input.lng) < 0.0001) {
    return { accepted: false, reason: 'zero_null_island' };
  }

  const v = state.vehicles.find((item) => item.imei === input.imei);
  if (!v) {
    if (input.source === 'HARDWARE' || input.source === 'TRACCAR') {
      recordUnregisteredDevice(input);
    }
    return { accepted: false, reason: 'unknown_imei' };
  }

  // Real hardware takes permanent precedence over simulator ticks
  if (input.source === 'SIMULATOR' && v.hasRealHardwareStream) {
    return { accepted: false, reason: 'simulator_yielded_to_hardware' };
  }
  if (input.source === 'HARDWARE' || input.source === 'TRACCAR') {
    v.hasRealHardwareStream = true;
  }

  const nowIso = new Date().toISOString();
  const recordedIso = input.recordedAt && !Number.isNaN(new Date(input.recordedAt).getTime())
    ? new Date(input.recordedAt).toISOString()
    : nowIso;
  const recordedMs = new Date(recordedIso).getTime();
  const prevPt = { lat: v.telemetry.lat, lng: v.telemetry.lng };
  const hasPrevFix = Boolean(v.lastFixAt) && !(Math.abs(prevPt.lat) < 0.0001 && Math.abs(prevPt.lng) < 0.0001);
  const prevFixMs = hasPrevFix ? new Date(v.lastFixAt || v.telemetry.recordedAt).getTime() || 0 : 0;

  // Determine whether this is a buffered/history packet ('H' flag or older timestamp than last real fix)
  // IMPORTANT: Never classify the FIRST real GPS fix of a newly registered vehicle as history!
  const isHistory = Boolean(input.isHistory || (hasPrevFix && prevFixMs > 0 && recordedMs + 5000 < prevFixMs && input.source !== 'SIMULATOR'));

  const rel = buildGeofenceRelativeLabel({ lat: input.lat, lng: input.lng }, state.geofences, state.pois);
  const clampedSpeed = typeof input.speedKmph === 'number' && Number.isFinite(input.speedKmph)
    ? Math.max(0, Math.min(250, Math.round(input.speedKmph * 10) / 10))
    : v.telemetry.speedKmph;

  // Check for impossible GPS teleport jumps (> 250 km/h implied speed) on live packets
  const movedM = hasPrevFix ? haversineMeters(prevPt, { lat: input.lat, lng: input.lng }) : 0;
  const dtSec = hasPrevFix && prevFixMs > 0 && recordedMs > prevFixMs ? (recordedMs - prevFixMs) / 1000 : 0;
  if (!isHistory && hasPrevFix && input.source !== 'TEST' && input.source !== 'SIMULATOR' && dtSec > 0 && dtSec < 3600) {
    const impliedKmph = (movedM / 1000) / (dtSec / 3600);
    if (movedM > 2000 && impliedKmph > MAX_TELEPORT_SPEED_KMPH) {
      return { accepted: false, reason: `teleport_jump_${Math.round(impliedKmph)}_kmph` };
    }
  }

  const nextHeading = typeof input.heading === 'number' && Number.isFinite(input.heading)
    ? Math.round(input.heading) % 360
    : hasPrevFix && movedM > 5 ? Math.round(bearingDegrees(prevPt, { lat: input.lat, lng: input.lng })) : v.telemetry.heading;

  const point: TelemetryPoint = {
    lat: Number(input.lat.toFixed(6)),
    lng: Number(input.lng.toFixed(6)),
    speedKmph: clampedSpeed,
    heading: nextHeading,
    ignition: typeof input.ignition === 'boolean' ? input.ignition : v.telemetry.ignition,
    acOn: typeof input.acOn === 'boolean' ? input.acOn : v.telemetry.acOn,
    doorOpen: typeof input.doorOpen === 'boolean' ? input.doorOpen : v.telemetry.doorOpen,
    charging: typeof input.charging === 'boolean' ? input.charging : v.telemetry.charging,
    externalVoltage: typeof input.externalVoltage === 'number' ? Number(input.externalVoltage.toFixed(1)) : v.telemetry.externalVoltage,
    batteryPct: typeof input.batteryPct === 'number' ? Math.max(0, Math.min(100, Math.round(input.batteryPct))) : v.telemetry.batteryPct,
    satellites: typeof input.satellites === 'number' ? input.satellites : v.telemetry.satellites,
    fuelLiters: typeof input.fuelLiters === 'number' ? Number(input.fuelLiters.toFixed(2)) : v.telemetry.fuelLiters,
    fuelCapacity: v.telemetry.fuelCapacity,
    tempC: typeof input.tempC === 'number' ? Number(input.tempC.toFixed(1)) : v.telemetry.tempC,
    humidityPct: v.telemetry.humidityPct,
    socPct: typeof input.socPct === 'number' ? Number(input.socPct.toFixed(1)) : v.telemetry.socPct,
    recordedAt: recordedIso,
    address: rel.label || v.telemetry.address,
    geofenceRelative: rel.label,
  };

  // History ('H') packets populate playback chronologically without overwriting live position
  if (isHistory) {
    v.playbackHistory.push(point);
    v.playbackHistory.sort((a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime());
    if (v.playbackHistory.length > MAX_PLAYBACK_POINTS) {
      v.playbackHistory.splice(0, v.playbackHistory.length - MAX_PLAYBACK_POINTS);
    }
    if (v.isAis140 && input.rawPayload) {
      void forwardAis140DualIp(v, input.rawPayload);
    }
    scheduleSaveState(state);
    return { accepted: true, vehicle: v, isHistory: true, alertsCreated: 0 };
  }

  // Compute active geofences + corridor speed limit BEFORE KPI update so overspeedKm is exact
  const insideFences = state.geofences.filter((f) => isInsideGeofence({ lat: point.lat, lng: point.lng }, f));
  const insideNames = insideFences.map((f) => f.name);
  const activeCorridor = insideFences.find(
    (f) => f.category === 'CORRIDOR' && typeof f.speedLimitKmph === 'number' && f.speedLimitKmph > 0
  );
  const overspeedRule = state.alertRules.find((r) => r.enabled && r.eventType === 'Overspeed' && r.thresholdValue > 0);
  const rawVehicleLimit = Number(v.attributes?.overspeedLimitKmph);
  const vehicleSpeedLimitKmph =
    Number.isFinite(rawVehicleLimit) && rawVehicleLimit >= 20 && rawVehicleLimit <= 200
      ? rawVehicleLimit
      : undefined;
  const activeSpeedLimitKmph =
    activeCorridor?.speedLimitKmph && vehicleSpeedLimitKmph
      ? Math.min(activeCorridor.speedLimitKmph, vehicleSpeedLimitKmph)
      : activeCorridor?.speedLimitKmph ??
        vehicleSpeedLimitKmph ??
        overspeedRule?.thresholdValue ??
        DEFAULT_OVERSPEED_LIMIT_KMPH;

  // Detect harsh braking, rapid acceleration, towing, and safe-parking violation before replacing telemetry
  const prevTelemetry = v.telemetry;
  const prevSpeed = prevTelemetry.speedKmph;
  const harshBraking = prevSpeed - clampedSpeed >= 25 && dtSec > 0 && dtSec <= 10;
  const rapidAccel = clampedSpeed - prevSpeed >= 25 && dtSec > 0 && dtSec <= 10;
  const safeParkingMoved = v.safeParking.enabled && (clampedSpeed > 3 || movedM > 50);
  const towing = !point.ignition && clampedSpeed > 8 && movedM > 40;

  // Strictly mathematical KPI update (distance, moving/idle/parked min, avg/max speed, overspeed km, stops, fuel & mileage)
  const effectiveDtSec =
    input.source === 'SIMULATOR' && typeof input.elapsedSecOverride === 'number' && input.elapsedSecOverride > 0
      ? input.elapsedSecOverride
      : dtSec;
  applyTelemetryKpis(v, prevTelemetry, point, effectiveDtSec, activeSpeedLimitKmph);

  const prevStatus = v.status;
  const nextStatus: Vehicle['status'] = clampedSpeed > 2 ? 'MOVING' : point.ignition ? 'IDLE' : 'PARKED';

  v.telemetry = point;
  v.status = nextStatus;
  if (prevStatus !== nextStatus) v.statusSince = nowIso;
  v.lastUpdate = nowIso;
  v.lastFixAt = recordedIso;

  v.playbackHistory.push({ ...point });
  if (v.playbackHistory.length > MAX_PLAYBACK_POINTS) {
    v.playbackHistory.shift();
  }

  // Optional dual-IP AIS-140 government backend forwarding
  if (v.isAis140 && (input.source === 'HARDWARE' || input.source === 'TRACCAR')) {
    void forwardAis140DualIp(v, input.rawPayload ?? point);
  }

  // Evaluate alert rules + hardware alarms + corridor speed limits
  const ownerTenant = state.tenants.find((t) => t.id === v.tenantId) || state.tenants[0];
  const newAlerts = evaluateAlertRulesForVehicle(v, state.alertRules, insideNames, {
    tenant: ownerTenant,
    alertPreferences: state.alertPreferences,
    smsCostInr: config.smsCostInr,
    whatsappCostInr: config.whatsappCostInr,
    corridorSpeedLimitKmph: activeCorridor?.speedLimitKmph,
    corridorName: activeCorridor?.name,
    flags: {
      sos: input.sos,
      powerCut: input.powerCut,
      tamper: input.tamper,
      harshBraking,
      safeParkingMoved,
      towing,
    },
  });

  // Automated POI visit tracking (with IST daily rollover) — counts real outside -> inside transitions
  const curIstDay = getIstDateKey(recordedIso);
  if (poiVisitsIstDate && poiVisitsIstDate !== curIstDay) {
    for (const p of state.pois) {
      if (p.visitsToday !== 0) {
        p.visitsToday = 0;
        emitToTenant(io, p.tenantId, 'poi:updated', p);
      }
    }
  }
  poiVisitsIstDate = curIstDay;
  const curInsidePois = new Set<string>();
  for (const p of state.pois) {
    if (haversineMeters({ lat: point.lat, lng: point.lng }, { lat: p.lat, lng: p.lng }) <= Math.max(25, p.toleranceM)) {
      curInsidePois.add(p.id);
    }
  }
  const prevPois = prevInsidePoisMap.get(v.id);
  if (prevPois) {
    for (const poiId of curInsidePois) {
      if (!prevPois.has(poiId)) {
        const poiObj = state.pois.find((p) => p.id === poiId);
        if (poiObj) {
          poiObj.visitsToday += 1;
          emitToTenant(io, poiObj.tenantId, 'poi:updated', poiObj);
        }
      }
    }
  }
  prevInsidePoisMap.set(v.id, curInsidePois);

  // Automated Driver R.A.G. incident counters (harsh braking / rapid accel / overspeed -> assigned driver scorecard)
  const triggeredOverspeed = newAlerts.some((a) => a.type === 'Overspeed' || a.type === 'Corridor Overspeed');
  if (harshBraking || rapidAccel || triggeredOverspeed) {
    const driver = state.drivers.find(
      (d) => (v.driverId && d.id === v.driverId) || d.assignedVehicleId === v.id
    );
    if (driver) {
      if (harshBraking) driver.harshBraking += 1;
      if (rapidAccel) driver.rapidAccel += 1;
      if (triggeredOverspeed) driver.overspeedCount += 1;
      driver.ragScore = Math.max(
        0,
        Math.min(100, 100 - driver.harshBraking * 3 - driver.rapidAccel * 2 - driver.overspeedCount * 2)
      );
      driver.safetyGrade = driver.ragScore >= 80 ? 'G' : driver.ragScore >= 60 ? 'A' : 'R';
      emitToTenant(io, driver.tenantId, 'driver:updated', driver);
    }
  }

  for (const alt of newAlerts) {
    state.alerts.unshift(alt);
    if (state.alerts.length > 200) state.alerts.pop();
    emitToTenant(io, alt.tenantId, 'alert:new', alt);
    if (input.source !== 'SIMULATOR' && input.source !== 'TEST') {
      void persistAlertPg(alt);
      void dispatchAlertChannels(
        alt.channels,
        v.driverPhone || ownerTenant?.phone || '',
        alt.title,
        alt.subtitle,
        {
          email: state.alertPreferences.digestEmail || ownerTenant?.email,
          tenantId: alt.tenantId,
          critical: alt.severity === 'CRITICAL',
        }
      );
      void fanOutOutboundWebhooks(state.outboundWebhooks, 'alert', alt);
    }
  }

  if (input.source === 'HARDWARE' || input.source === 'TRACCAR') {
    void persistPositionPg(v, point);
    void fanOutOutboundWebhooks(state.outboundWebhooks, 'position', {
      vehicleId: v.id,
      regNumber: v.regNumber,
      imei: v.imei,
      status: v.status,
      telemetry: point,
    });
  }

  emitToTenant(io, v.tenantId, 'positions:batch', [
    {
      id: v.id,
      status: v.status,
      lastUpdate: v.lastUpdate,
      odometerKm: v.odometerKm,
      todayKm: v.todayKm,
      todayMovingMin: v.todayMovingMin,
      todayIdleMin: v.todayIdleMin,
      todayParkedMin: v.todayParkedMin,
      avgSpeedKmph: v.avgSpeedKmph,
      maxSpeedKmph: v.maxSpeedKmph,
      overspeedKm: v.overspeedKm,
      stopsCount: v.stopsCount,
      fuelConsumedL: v.fuelConsumedL,
      fuelFillL: v.fuelFillL,
      fuelTheftL: v.fuelTheftL,
      mileageKmpl: v.mileageKmpl,
      statsDateIst: v.statsDateIst,
      hasRealHardwareStream: v.hasRealHardwareStream,
      telemetry: v.telemetry,
    },
  ]);

  scheduleSaveState(state);
  return { accepted: true, vehicle: v, isHistory: false, alertsCreated: newAlerts.length };
}
