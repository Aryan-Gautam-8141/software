import type { TelemetryPoint, Vehicle } from '../types.js';
import { haversineMeters } from './geo.js';

export const DEFAULT_OVERSPEED_LIMIT_KMPH = 80;
const MAX_DT_SEC_PER_TICK = 600; // cap 10 min per gap so offline tunnels never over-credit time
const MIN_MOVED_METERS = 5;
const MAX_MOVED_METERS = 50_000;
const FUEL_SLOSH_NOISE_L = 0.15;
const FUEL_FILL_THRESHOLD_L = 1.5;
const FUEL_THEFT_THRESHOLD_L = 3.0;
const MIN_MILEAGE_FUEL_L = 0.5;
const MIN_MILEAGE_KM = 0.5;

/** Current calendar date in IST (YYYY-MM-DD) for daily counter rollover */
export function getIstDateKey(isoOrMs: string | number = Date.now()): string {
  const dt = new Date(isoOrMs);
  if (Number.isNaN(dt.getTime())) return new Date().toISOString().slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(dt);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export interface KpiUpdateResult {
  rolledOver: boolean;
  deltaKm: number;
  dtSecUsed: number;
  fuelDropDetectedL: number;
}

/**
 * Reset all daily ("today*") counters cleanly at 00:00 IST rollover.
 * Odometer (cumulative lifetime km) is preserved.
 */
export function resetDailyCounters(vehicle: Vehicle, istDateKey: string): void {
  vehicle.statsDateIst = istDateKey;
  vehicle.todayKm = 0;
  vehicle.todayMovingMin = 0;
  vehicle.todayIdleMin = 0;
  vehicle.todayParkedMin = 0;
  vehicle.avgSpeedKmph = 0;
  vehicle.maxSpeedKmph = 0;
  vehicle.overspeedKm = 0;
  vehicle.stopsCount = 0;
  vehicle.fuelConsumedL = 0;
  vehicle.fuelFillL = 0;
  vehicle.fuelTheftL = 0;
  vehicle.mileageKmpl = 0;
}

/** Recompute derived ratios (avg speed & mileage) strictly from cumulative counters */
export function recomputeDerivedKpis(vehicle: Vehicle): void {
  if (vehicle.todayMovingMin > 0 && vehicle.todayKm > 0) {
    const rawAvg = vehicle.todayKm / (vehicle.todayMovingMin / 60);
    // Clamp minor GPS rounding edge-cases so avg speed never exceeds recorded maxSpeedKmph
    const capped = vehicle.maxSpeedKmph > 0 ? Math.min(vehicle.maxSpeedKmph, rawAvg) : rawAvg;
    vehicle.avgSpeedKmph = Math.round(capped);
  } else {
    vehicle.avgSpeedKmph = 0;
  }

  if (vehicle.category !== 'EV' && vehicle.fuelConsumedL >= MIN_MILEAGE_FUEL_L && vehicle.todayKm >= MIN_MILEAGE_KM) {
    vehicle.mileageKmpl = Number((vehicle.todayKm / vehicle.fuelConsumedL).toFixed(1));
  } else {
    vehicle.mileageKmpl = 0;
  }
}

/**
 * Pure mathematical KPI update executed on every live GPS telemetry packet.
 * Updates:
 *   - odometerKm, todayKm, overspeedKm
 *   - todayMovingMin, todayIdleMin, todayParkedMin, stopsCount
 *   - avgSpeedKmph (= todayKm / movingHours), maxSpeedKmph
 *   - fuelConsumedL, fuelFillL, fuelTheftL, mileageKmpl (= todayKm / fuelConsumedL)
 */
export function applyTelemetryKpis(
  vehicle: Vehicle,
  prevPoint: TelemetryPoint,
  nextPoint: TelemetryPoint,
  rawDtSec: number,
  speedLimitKmph = DEFAULT_OVERSPEED_LIMIT_KMPH
): KpiUpdateResult {
  const nextDateKey = getIstDateKey(nextPoint.recordedAt);
  let rolledOver = false;
  if (vehicle.statsDateIst && nextDateKey > vehicle.statsDateIst) {
    resetDailyCounters(vehicle, nextDateKey);
    rolledOver = true;
  } else if (!vehicle.statsDateIst) {
    vehicle.statsDateIst = nextDateKey;
  }

  const hasPrevFix = !(Math.abs(prevPoint.lat) < 0.0001 && Math.abs(prevPoint.lng) < 0.0001);
  const movedM = hasPrevFix
    ? haversineMeters(
        { lat: prevPoint.lat, lng: prevPoint.lng },
        { lat: nextPoint.lat, lng: nextPoint.lng }
      )
    : 0;
  const deltaKm = movedM >= MIN_MOVED_METERS && movedM <= MAX_MOVED_METERS ? movedM / 1000 : 0;

  // Lifetime odometer & today distance
  if (deltaKm > 0) {
    vehicle.odometerKm = Number((vehicle.odometerKm + deltaKm).toFixed(3));
    vehicle.todayKm = Number((vehicle.todayKm + deltaKm).toFixed(3));
    if (nextPoint.speedKmph > speedLimitKmph) {
      vehicle.overspeedKm = Number((vehicle.overspeedKm + deltaKm).toFixed(3));
    }
  }

  // Exact packet time delta (capped so long offline gaps don't distort daily buckets)
  const dtSecUsed = rawDtSec > 0 ? Math.min(MAX_DT_SEC_PER_TICK, rawDtSec) : 0;
  const dtMin = dtSecUsed / 60;
  if (dtMin > 0) {
    if (nextPoint.speedKmph > 2) {
      vehicle.todayMovingMin = Number((vehicle.todayMovingMin + dtMin).toFixed(3));
    } else if (nextPoint.ignition) {
      vehicle.todayIdleMin = Number((vehicle.todayIdleMin + dtMin).toFixed(3));
    } else {
      vehicle.todayParkedMin = Number((vehicle.todayParkedMin + dtMin).toFixed(3));
    }
  }

  // Max speed & stop counter
  if (nextPoint.speedKmph > vehicle.maxSpeedKmph) {
    vehicle.maxSpeedKmph = Math.round(nextPoint.speedKmph);
  }
  const prevMoving = prevPoint.speedKmph > 2;
  const nextMoving = nextPoint.speedKmph > 2;
  if (prevMoving && !nextMoving) {
    vehicle.stopsCount += 1;
  }

  // Fuel sensor mathematical accounting (non-EV with real previous fix & fuel reading — stops fake fills on boot/reconnect!)
  let fuelDropDetectedL = 0;
  if (
    hasPrevFix &&
    prevPoint.fuelLiters > 0 &&
    vehicle.category !== 'EV' &&
    nextPoint.fuelCapacity > 0 &&
    nextPoint.fuelLiters >= 0
  ) {
    const deltaFuel = Number((nextPoint.fuelLiters - prevPoint.fuelLiters).toFixed(3));
    if (deltaFuel >= FUEL_FILL_THRESHOLD_L) {
      vehicle.fuelFillL = Number((vehicle.fuelFillL + deltaFuel).toFixed(2));
    } else if (deltaFuel <= -FUEL_THEFT_THRESHOLD_L && nextPoint.speedKmph <= 2) {
      const theft = Math.abs(deltaFuel);
      vehicle.fuelTheftL = Number((vehicle.fuelTheftL + theft).toFixed(2));
      fuelDropDetectedL = theft;
    } else if (deltaFuel <= -FUEL_SLOSH_NOISE_L) {
      vehicle.fuelConsumedL = Number((vehicle.fuelConsumedL + Math.abs(deltaFuel)).toFixed(2));
    }
  }

  recomputeDerivedKpis(vehicle);
  return { rolledOver, deltaKm, dtSecUsed, fuelDropDetectedL };
}

export interface ComputedPeriodStats {
  todayKm: number;
  todayMovingMin: number;
  todayIdleMin: number;
  todayParkedMin: number;
  avgSpeedKmph: number;
  maxSpeedKmph: number;
  overspeedKm: number;
  stopsCount: number;
  fuelConsumedL: number;
  fuelFillL: number;
  fuelTheftL: number;
  mileageKmpl: number;
  pointCount: number;
}

/**
 * Mathematically compute KPIs purely from a chronological list of GPS TelemetryPoints
 * (used for historical date pills inside the Map View Live Panel & reports).
 */
export function computeStatsFromHistory(
  points: TelemetryPoint[],
  category: Vehicle['category'],
  speedLimitKmph = DEFAULT_OVERSPEED_LIMIT_KMPH
): ComputedPeriodStats {
  const sorted = [...points].sort(
    (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()
  );
  if (sorted.length === 0) {
    return {
      todayKm: 0,
      todayMovingMin: 0,
      todayIdleMin: 0,
      todayParkedMin: 0,
      avgSpeedKmph: 0,
      maxSpeedKmph: 0,
      overspeedKm: 0,
      stopsCount: 0,
      fuelConsumedL: 0,
      fuelFillL: 0,
      fuelTheftL: 0,
      mileageKmpl: 0,
      pointCount: 0,
    };
  }

  let totalKm = 0;
  let movingMin = 0;
  let idleMin = 0;
  let parkedMin = 0;
  let maxSpeed = Math.round(sorted[0].speedKmph || 0);
  let overspeedKm = 0;
  let stops = 0;
  let fuelConsumed = 0;
  let fuelFill = 0;
  let fuelTheft = 0;

  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    const dtSec = Math.max(
      0,
      Math.min(MAX_DT_SEC_PER_TICK, (new Date(cur.recordedAt).getTime() - new Date(prev.recordedAt).getTime()) / 1000)
    );
    const movedM = haversineMeters({ lat: prev.lat, lng: prev.lng }, { lat: cur.lat, lng: cur.lng });
    const dKm = movedM >= MIN_MOVED_METERS && movedM <= MAX_MOVED_METERS ? movedM / 1000 : 0;
    totalKm += dKm;
    if (cur.speedKmph > speedLimitKmph) overspeedKm += dKm;
    if (cur.speedKmph > maxSpeed) maxSpeed = Math.round(cur.speedKmph);

    const dMin = dtSec / 60;
    if (cur.speedKmph > 2) movingMin += dMin;
    else if (cur.ignition) idleMin += dMin;
    else parkedMin += dMin;

    if (prev.speedKmph > 2 && cur.speedKmph <= 2) stops += 1;

    if (category !== 'EV' && cur.fuelCapacity > 0 && prev.fuelLiters > 0 && cur.fuelLiters >= 0) {
      const df = cur.fuelLiters - prev.fuelLiters;
      if (df >= FUEL_FILL_THRESHOLD_L) fuelFill += df;
      else if (df <= -FUEL_THEFT_THRESHOLD_L && cur.speedKmph <= 2) fuelTheft += Math.abs(df);
      else if (df <= -FUEL_SLOSH_NOISE_L) fuelConsumed += Math.abs(df);
    }
  }

  const avgSpeed =
    movingMin > 0 && totalKm > 0
      ? Math.round(Math.min(maxSpeed || 250, totalKm / (movingMin / 60)))
      : 0;
  const mileage =
    category !== 'EV' && fuelConsumed >= MIN_MILEAGE_FUEL_L && totalKm >= MIN_MILEAGE_KM
      ? Number((totalKm / fuelConsumed).toFixed(1))
      : 0;

  return {
    todayKm: Number(totalKm.toFixed(1)),
    todayMovingMin: Math.round(movingMin),
    todayIdleMin: Math.round(idleMin),
    todayParkedMin: Math.round(parkedMin),
    avgSpeedKmph: avgSpeed,
    maxSpeedKmph: maxSpeed,
    overspeedKm: Number(overspeedKm.toFixed(1)),
    stopsCount: stops,
    fuelConsumedL: Number(fuelConsumed.toFixed(1)),
    fuelFillL: Number(fuelFill.toFixed(1)),
    fuelTheftL: Number(fuelTheft.toFixed(1)),
    mileageKmpl: mileage,
    pointCount: sorted.length,
  };
}
