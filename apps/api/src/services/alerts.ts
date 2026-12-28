import crypto from 'node:crypto';
import type { AlertItem, AlertPreferences, AlertRule, Tenant, Vehicle } from '../types.js';

/** TrackoBit-inspired 11 dynamic alert template tokens */
export const ALERT_TEMPLATE_TOKENS = [
  '{VehicleNumber}',
  '{VehicleAlias}',
  '{IMEI}',
  '{Latitude}',
  '{Longitude}',
  '{Address}',
  '{Speed}',
  '{Time}',
  '{Status}',
  '{SensorValue}',
  '{VehicleType}',
] as const;

export const ALERT_EVENT_TYPES = [
  'Overspeed',
  'Ignition On',
  'Ignition Off',
  'GeoFence In',
  'GeoFence Out',
  'Geofence Exit Without Trip',
  'Panic / SOS On',
  'Battery Disconnect',
  'Power Cut',
  'Device Detached',
  'Towing Alert',
  'Safe Parking Violation',
  'Jamming Alert',
  'GNSS Jamming Alert',
  'Idle',
  'Parked',
  'Unauthorized Stop',
  'Abnormal Stoppage',
  'Route Deviation',
  'AC Change',
  'Door Open',
  'Fuel Drop / Theft',
  'Temperature Breach',
  'Seat Belt',
  'Harsh Braking',
  'Driver Fatigue (AI)',
  'Lane Departure (AI)',
  'Under Drive Daily Distance',
  'Over Drive Daily Distance',
  'Document Expiry',
  'Maintenance Required',
  'Unreachable / Offline',
] as const;

export interface PreviousVehicleSnapshot {
  ignition: boolean;
  acOn: boolean;
  doorOpen: boolean;
  insideFences: string[];
  speedKmph: number;
  lat: number;
  lng: number;
  status: Vehicle['status'];
  recordedAtMs: number;
}

const lastFiredMap = new Map<string, number>();
const prevStateMap = new Map<string, PreviousVehicleSnapshot>();
const activeCorridorBreachSet = new Set<string>();
const CORRIDOR_JITTER_KMPH = 3;

export function resetAlertStateForTests() {
  lastFiredMap.clear();
  prevStateMap.clear();
  activeCorridorBreachSet.clear();
}

export function renderAlertTemplate(
  template: string,
  vehicle: Vehicle,
  sensorValue = ''
): string {
  const map: Record<string, string> = {
    '{VehicleNumber}': vehicle.regNumber,
    '{VehicleAlias}': vehicle.alias,
    '{IMEI}': vehicle.imei,
    '{Latitude}': vehicle.telemetry.lat.toFixed(5),
    '{Longitude}': vehicle.telemetry.lng.toFixed(5),
    '{Address}': vehicle.telemetry.geofenceRelative || vehicle.telemetry.address,
    '{Speed}': String(Math.round(vehicle.telemetry.speedKmph)),
    '{Time}': new Date(vehicle.telemetry.recordedAt).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }),
    '{Status}': vehicle.status,
    '{SensorValue}': sensorValue,
    '{VehicleType}': vehicle.category,
  };
  let out = template;
  for (const [token, val] of Object.entries(map)) {
    out = out.split(token).join(val);
  }
  return out;
}

export interface AlertEventFlags {
  sos?: boolean;
  powerCut?: boolean;
  tamper?: boolean;
  harshBraking?: boolean;
  onTrip?: boolean;
  towing?: boolean;
  safeParkingMoved?: boolean;
}

export interface AlertEvalContext {
  tenant?: Tenant;
  alertPreferences?: AlertPreferences;
  smsCostInr?: number;
  whatsappCostInr?: number;
  flags?: AlertEventFlags;
  corridorSpeedLimitKmph?: number;
  corridorName?: string;
}

function isQuietHours(prefs?: AlertPreferences): boolean {
  if (!prefs?.quietHoursEnabled) return false;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const curH = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const curM = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const curMin = curH * 60 + curM;
  const [sh, sm] = (prefs.quietStart || '23:00').split(':').map(Number);
  const [eh, em] = (prefs.quietEnd || '06:00').split(':').map(Number);
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (startMin > endMin) {
    return curMin >= startMin || curMin < endMin;
  }
  return curMin >= startMin && curMin < endMin;
}

export function evaluateAlertRulesForVehicle(
  vehicle: Vehicle,
  rules: AlertRule[],
  insideFenceNames: string[],
  ctx: AlertEvalContext = {}
): AlertItem[] {
  const now = Date.now();
  const prev = prevStateMap.get(vehicle.id);
  const created: AlertItem[] = [];
  const quiet = isQuietHours(ctx.alertPreferences);
  const flags = ctx.flags || {};

  const prevSet = new Set(prev?.insideFences || []);
  const curSet = new Set(insideFenceNames);
  const enteredFences = prev ? insideFenceNames.filter((n) => !prevSet.has(n)) : [];
  const exitedFences = prev ? (prev.insideFences || []).filter((n) => !curSet.has(n)) : [];

  const ignTurnedOn = Boolean(prev && !prev.ignition && vehicle.telemetry.ignition);
  const ignTurnedOff = Boolean(prev && prev.ignition && !vehicle.telemetry.ignition);
  const acChanged = Boolean(prev && prev.acOn !== vehicle.telemetry.acOn);
  const doorOpened = Boolean(prev && !prev.doorOpen && vehicle.telemetry.doorOpen);

  // Built-in critical hardware alerts that fire immediately even without a custom rule
  const pushCritical = (
    type: string,
    badge: string,
    title: string,
    subtitle: string,
    geofenceName?: string,
    cooldownMs = 30_000
  ) => {
    const key = `builtin:${type}:${vehicle.id}`;
    const last = lastFiredMap.get(key) || 0;
    if (now - last < cooldownMs) return;
    lastFiredMap.set(key, now);
    const critChannels: string[] = [];
    if (ctx.alertPreferences?.pushEnabled ?? true) critChannels.push('PUSH');
    if ((ctx.alertPreferences?.soundEnabled ?? true) && !quiet) critChannels.push('SOUND');
    if ((ctx.alertPreferences?.smsEnabled ?? true) && !quiet) {
      const smsCost = ctx.smsCostInr ?? 0.25;
      if (!ctx.tenant || ctx.tenant.alertWalletInr >= smsCost) {
        if (ctx.tenant) ctx.tenant.alertWalletInr = Number((ctx.tenant.alertWalletInr - smsCost).toFixed(2));
        critChannels.push('SMS');
      }
    }
    if ((ctx.alertPreferences?.whatsappEnabled ?? true) && !quiet) {
      const waCost = ctx.whatsappCostInr ?? 0.8;
      if (!ctx.tenant || ctx.tenant.alertWalletInr >= waCost) {
        if (ctx.tenant) ctx.tenant.alertWalletInr = Number((ctx.tenant.alertWalletInr - waCost).toFixed(2));
        critChannels.push('WHATSAPP');
      }
    }
    created.push({
      id: `alt-${crypto.randomUUID().slice(0, 12)}`,
      tenantId: vehicle.tenantId,
      vehicleId: vehicle.id,
      regNumber: vehicle.regNumber,
      type,
      category: 'STANDARD',
      severity: 'CRITICAL',
      title,
      subtitle,
      badge,
      badgeColor: '#dc2626',
      lat: vehicle.telemetry.lat,
      lng: vehicle.telemetry.lng,
      geofenceName,
      channels: critChannels.length > 0 ? critChannels : ['IN_APP'],
      ackStatus: 'NEW',
      createdAt: new Date(now).toISOString(),
    });
  };

  if (flags.sos) {
    pushCritical(
      'Panic / SOS On',
      'SO',
      `SOS Panic Button: ${vehicle.regNumber}`,
      `Emergency packet received from IMEI ${vehicle.imei} at ${vehicle.telemetry.lat.toFixed(5)}, ${vehicle.telemetry.lng.toFixed(5)}`
    );
  }
  if (flags.powerCut) {
    pushCritical(
      'Power Cut',
      'PC',
      `Main Power Cut: ${vehicle.regNumber}`,
      `External battery disconnected or low (${vehicle.telemetry.externalVoltage.toFixed(1)}V) on ${vehicle.regNumber}`
    );
  }
  if (flags.tamper) {
    pushCritical(
      'Device Detached',
      'TM',
      `Device Tamper / Vibration: ${vehicle.regNumber}`,
      `Tamper event reported by IMEI ${vehicle.imei}`
    );
  }
  if (flags.safeParkingMoved) {
    pushCritical(
      'Safe Parking Violation',
      'SP',
      `Safe Parking Breach: ${vehicle.regNumber}`,
      `${vehicle.regNumber} moved while Safe Parking lock was active (${Math.round(vehicle.telemetry.speedKmph)} km/h)`
    );
  }
  if (flags.towing) {
    pushCritical(
      'Towing Alert',
      'TW',
      `Towing Detected: ${vehicle.regNumber}`,
      `Moving at ${Math.round(vehicle.telemetry.speedKmph)} km/h while ignition is OFF`
    );
  }
  const corridorKey = `${vehicle.id}:${ctx.corridorName || 'corridor'}`;
  if (typeof ctx.corridorSpeedLimitKmph === 'number' && ctx.corridorSpeedLimitKmph > 0) {
    const spd = vehicle.telemetry.speedKmph;
    const isAlreadyBreaching = activeCorridorBreachSet.has(corridorKey);
    const triggerLimit = isAlreadyBreaching
      ? ctx.corridorSpeedLimitKmph
      : ctx.corridorSpeedLimitKmph + CORRIDOR_JITTER_KMPH;
    if (spd > triggerLimit) {
      activeCorridorBreachSet.add(corridorKey);
      const corridorCooldownMs =
        Math.max(30, ctx.alertPreferences?.defaultCooldownSec || 180) * 1000;
      pushCritical(
        'Corridor Overspeed',
        'CS',
        `Corridor Speed Breach: ${vehicle.regNumber}`,
        `${Math.round(spd)} km/h exceeds ${ctx.corridorSpeedLimitKmph} km/h limit on ${ctx.corridorName || 'highway corridor'}`,
        ctx.corridorName,
        corridorCooldownMs
      );
    } else if (spd <= ctx.corridorSpeedLimitKmph) {
      activeCorridorBreachSet.delete(corridorKey);
    }
  }

  // User-configured rules
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const key = `${rule.id}:${vehicle.id}`;
    const last = lastFiredMap.get(key) || 0;
    const cooldownMs = Math.max(5, rule.cooldownSeconds || ctx.alertPreferences?.defaultCooldownSec || 180) * 1000;
    if (now - last < cooldownMs) continue;

    if (rule.geofenceFilter === 'INSIDE_ANY' && insideFenceNames.length === 0) continue;
    if (rule.geofenceFilter === 'OUTSIDE_ANY' && insideFenceNames.length > 0) continue;
    if (rule.tripFilter === 'ON_TRIP' && !flags.onTrip && !vehicle.telemetry.ignition) continue;
    if (rule.tripFilter === 'OFF_TRIP' && (flags.onTrip || vehicle.telemetry.speedKmph > 5)) continue;

    let triggered = false;
    let sensorStr = '';
    let severity: AlertItem['severity'] = 'WARN';
    let badge = 'AL';
    let badgeColor = '#f2790d';
    let gfName = insideFenceNames[0];

    switch (rule.eventType) {
      case 'Overspeed': {
        const spd = vehicle.telemetry.speedKmph;
        triggered = compareMetric(spd, rule.conditionOp, rule.thresholdValue, rule.thresholdMax);
        sensorStr = `${Math.round(spd)} km/h`;
        severity = spd >= rule.thresholdValue + 15 ? 'CRITICAL' : 'WARN';
        badge = 'OS';
        badgeColor = '#dc2626';
        break;
      }
      case 'Ignition On':
        triggered = ignTurnedOn;
        sensorStr = 'IGN ON';
        severity = 'INFO';
        badge = 'IG';
        badgeColor = '#0e7a3d';
        break;
      case 'Ignition Off':
        triggered = ignTurnedOff;
        sensorStr = 'IGN OFF';
        severity = 'INFO';
        badge = 'IG';
        badgeColor = '#64748b';
        break;
      case 'GeoFence In':
        if (enteredFences.length > 0) {
          triggered = true;
          gfName = enteredFences[0];
          sensorStr = `Entered ${gfName}`;
          severity = 'INFO';
          badge = 'GF';
          badgeColor = '#0e7a3d';
        }
        break;
      case 'GeoFence Out':
      case 'Geofence Exit Without Trip':
        if (exitedFences.length > 0 && (rule.eventType === 'GeoFence Out' || !flags.onTrip)) {
          triggered = true;
          gfName = exitedFences[0];
          sensorStr = `Exited ${gfName}`;
          severity = 'WARN';
          badge = 'GF';
          badgeColor = '#f2790d';
        }
        break;
      case 'AC Change':
        if (acChanged) {
          triggered = true;
          sensorStr = vehicle.telemetry.acOn ? 'AC ON' : 'AC OFF';
          severity = 'INFO';
          badge = 'AC';
          badgeColor = '#0284c7';
        }
        break;
      case 'Door Open':
        if (doorOpened) {
          triggered = true;
          sensorStr = 'Door Opened';
          severity = 'WARN';
          badge = 'DR';
          badgeColor = '#d97706';
        }
        break;
      case 'Idle':
        if (vehicle.status === 'IDLE' && vehicle.todayIdleMin >= rule.thresholdValue) {
          triggered = true;
          sensorStr = `${vehicle.todayIdleMin} min idle`;
          severity = 'WARN';
          badge = 'ID';
          badgeColor = '#f2790d';
        }
        break;
      case 'Temperature Breach':
        if (typeof vehicle.telemetry.tempC === 'number') {
          const temp = vehicle.telemetry.tempC;
          triggered = compareMetric(temp, rule.conditionOp, rule.thresholdValue, rule.thresholdMax);
          sensorStr = `${temp.toFixed(1)}°C`;
          severity = 'CRITICAL';
          badge = 'TM';
          badgeColor = '#0284c7';
        }
        break;
      case 'Fuel Drop / Theft':
        if (vehicle.fuelTheftL >= rule.thresholdValue && vehicle.telemetry.speedKmph === 0) {
          triggered = true;
          sensorStr = `-${vehicle.fuelTheftL.toFixed(1)} L`;
          severity = 'CRITICAL';
          badge = 'FL';
          badgeColor = '#d97706';
        }
        break;
      case 'Harsh Braking':
        if (flags.harshBraking) {
          triggered = true;
          sensorStr = `${Math.round(vehicle.telemetry.speedKmph)} km/h`;
          severity = 'WARN';
          badge = 'HB';
          badgeColor = '#dc2626';
        }
        break;
      case 'Parked':
        if (vehicle.status === 'PARKED' && vehicle.todayParkedMin >= rule.thresholdValue) {
          triggered = true;
          sensorStr = `${vehicle.todayParkedMin} min parked`;
          severity = 'INFO';
          badge = 'PK';
          badgeColor = '#1976d2';
        }
        break;
      case 'GNSS Jamming Alert':
      case 'Jamming Alert':
        if (vehicle.telemetry.satellites === 0 && vehicle.telemetry.speedKmph > 10) {
          triggered = true;
          sensorStr = `0 sat @ ${Math.round(vehicle.telemetry.speedKmph)} km/h`;
          severity = 'CRITICAL';
          badge = 'JM';
          badgeColor = '#dc2626';
        }
        break;
      case 'Under Drive Daily Distance':
        if (vehicle.todayKm < rule.thresholdValue && vehicle.todayMovingMin >= 60) {
          triggered = true;
          sensorStr = `${vehicle.todayKm.toFixed(1)} km`;
          severity = 'INFO';
          badge = 'UD';
          badgeColor = '#64748b';
        }
        break;
      case 'Over Drive Daily Distance':
        if (vehicle.todayKm > rule.thresholdValue) {
          triggered = true;
          sensorStr = `${vehicle.todayKm.toFixed(1)} km`;
          severity = 'WARN';
          badge = 'OD';
          badgeColor = '#f2790d';
        }
        break;
      case 'Panic / SOS On':
        if (flags.sos) {
          triggered = true;
          sensorStr = 'SOS';
          severity = 'CRITICAL';
          badge = 'SO';
          badgeColor = '#dc2626';
        }
        break;
      case 'Power Cut':
      case 'Battery Disconnect':
        if (flags.powerCut) {
          triggered = true;
          sensorStr = `${vehicle.telemetry.externalVoltage.toFixed(1)}V`;
          severity = 'CRITICAL';
          badge = 'PC';
          badgeColor = '#dc2626';
        }
        break;
      default:
        break;
    }

    if (triggered) {
      lastFiredMap.set(key, now);
      const activeChannels: string[] = [];
      if (rule.channels.push && (ctx.alertPreferences?.pushEnabled ?? true)) activeChannels.push('PUSH');
      if (rule.channels.sound && (ctx.alertPreferences?.soundEnabled ?? true) && !quiet) activeChannels.push('SOUND');
      if (rule.channels.email && (ctx.alertPreferences?.emailEnabled ?? true)) activeChannels.push('EMAIL');
      if (rule.channels.telegram) activeChannels.push('TELEGRAM');

      // Debit alert INR wallet on paid SMS / WhatsApp channels (skip if insufficient balance)
      if (rule.channels.sms && (ctx.alertPreferences?.smsEnabled ?? true) && !quiet) {
        const cost = ctx.smsCostInr ?? 0.25;
        if (!ctx.tenant || ctx.tenant.alertWalletInr >= cost) {
          if (ctx.tenant) ctx.tenant.alertWalletInr = Number((ctx.tenant.alertWalletInr - cost).toFixed(2));
          activeChannels.push('SMS');
        }
      }
      if (rule.channels.whatsapp && (ctx.alertPreferences?.whatsappEnabled ?? true) && !quiet) {
        const cost = ctx.whatsappCostInr ?? 0.8;
        if (!ctx.tenant || ctx.tenant.alertWalletInr >= cost) {
          if (ctx.tenant) ctx.tenant.alertWalletInr = Number((ctx.tenant.alertWalletInr - cost).toFixed(2));
          activeChannels.push('WHATSAPP');
        }
      }

      created.push({
        id: `alt-${crypto.randomUUID().slice(0, 12)}`,
        tenantId: vehicle.tenantId,
        vehicleId: vehicle.id,
        regNumber: vehicle.regNumber,
        type: rule.eventType,
        category: rule.eventType.includes('(AI)') ? 'AI' : 'STANDARD',
        severity,
        title: `${rule.eventType}: ${vehicle.regNumber}`,
        subtitle: renderAlertTemplate(rule.messageTemplate, vehicle, sensorStr),
        badge,
        badgeColor,
        lat: vehicle.telemetry.lat,
        lng: vehicle.telemetry.lng,
        geofenceName: gfName,
        channels: activeChannels.length > 0 ? activeChannels : ['PUSH'],
        ackStatus: 'NEW',
        createdAt: new Date(now).toISOString(),
      });
    }
  }

  prevStateMap.set(vehicle.id, {
    ignition: vehicle.telemetry.ignition,
    acOn: vehicle.telemetry.acOn,
    doorOpen: vehicle.telemetry.doorOpen,
    insideFences: [...insideFenceNames],
    speedKmph: vehicle.telemetry.speedKmph,
    lat: vehicle.telemetry.lat,
    lng: vehicle.telemetry.lng,
    status: vehicle.status,
    recordedAtMs: new Date(vehicle.telemetry.recordedAt).getTime() || now,
  });

  return created;
}

function compareMetric(val: number, op: AlertRule['conditionOp'], target: number, max?: number): boolean {
  switch (op) {
    case 'EQ':
      return val === target;
    case 'GT':
      return val > target;
    case 'LT':
      return val < target;
    case 'GTE':
      return val >= target;
    case 'LTE':
      return val <= target;
    case 'RANGE':
      return val >= target && val <= (max ?? target);
    default:
      return false;
  }
}
