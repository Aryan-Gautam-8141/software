import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import type { LatLng } from '../types.js';
import { bearingDegrees, distanceToSegmentMeters, haversineMeters } from './geo.js';

export interface RoadPolyline {
  points: LatLng[];
  cumDistM: number[];
  totalDistM: number;
  source: 'OSRM' | 'FALLBACK';
}

const CACHE_FILE = path.join(config.dataDir, 'corridors-cache.json');
const CACHE_VERSION = 2;
const MAX_POINTS_PER_CORRIDOR = 4000;
const RDP_EPSILON_METERS = 8;

const cachedRoutes = new Map<string, RoadPolyline>();

export function buildRoadPolyline(points: LatLng[], source: 'OSRM' | 'FALLBACK'): RoadPolyline {
  const cumDistM: number[] = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineMeters(points[i - 1], points[i]);
    cumDistM.push(total);
  }
  return { points, cumDistM, totalDistM: total, source };
}

/**
 * Ramer-Douglas-Peucker simplification in meters.
 * Preserves sharp city turns, roundabouts, and intersections while dropping redundant collinear highway points.
 */
export function rdpSimplify(points: LatLng[], epsilonM = RDP_EPSILON_METERS): LatLng[] {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;
    let maxDist = -1;
    let maxIdx = start;
    const a = points[start];
    const b = points[end];
    for (let i = start + 1; i < end; i++) {
      const d = distanceToSegmentMeters(points[i], a, b);
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }
    if (maxDist > epsilonM) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: LatLng[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(points[i]);
  }
  return out;
}

function capPoints(points: LatLng[], maxPoints: number): LatLng[] {
  if (points.length <= maxPoints) return points;
  // Iteratively relax epsilon so curves remain faithful while staying under maxPoints
  let eps = RDP_EPSILON_METERS;
  let simplified = rdpSimplify(points, eps);
  while (simplified.length > maxPoints && eps < 80) {
    eps *= 1.5;
    simplified = rdpSimplify(points, eps);
  }
  if (simplified.length <= maxPoints) return simplified;
  const out: LatLng[] = [simplified[0]];
  const step = (simplified.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    out.push(simplified[Math.round(i * step)]);
  }
  out.push(simplified[simplified.length - 1]);
  return out;
}

/** Sample exact (lat, lng, heading) at distance `distM` along a road polyline */
export function samplePointAtDistance(
  route: RoadPolyline,
  distM: number,
  direction: 1 | -1 = 1
): { lat: number; lng: number; heading: number } {
  const pts = route.points;
  const cum = route.cumDistM;
  if (pts.length === 0) return { lat: 26.9124, lng: 75.7873, heading: 0 };
  if (pts.length === 1 || route.totalDistM <= 0) {
    return { lat: pts[0].lat, lng: pts[0].lng, heading: 0 };
  }

  const clamped = Math.max(0, Math.min(route.totalDistM, distM));
  let lo = 0;
  let hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid + 1] < clamped) lo = mid + 1;
    else hi = mid;
  }

  const segStart = cum[lo];
  const segLen = Math.max(0.001, cum[lo + 1] - segStart);
  const t = Math.max(0, Math.min(1, (clamped - segStart) / segLen));
  const a = pts[lo];
  const b = pts[lo + 1];

  const lat = Number((a.lat + (b.lat - a.lat) * t).toFixed(6));
  const lng = Number((a.lng + (b.lng - a.lng) * t).toFixed(6));
  const heading = direction === 1 ? Math.round(bearingDegrees(a, b)) : Math.round(bearingDegrees(b, a));
  return { lat, lng, heading };
}

/** Find the closest distance-along-route to seed a vehicle right onto the road */
export function findNearestDistanceOnRoute(route: RoadPolyline, target: LatLng): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < route.points.length; i++) {
    const d = haversineMeters(route.points[i], target);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return route.cumDistM[bestIdx] || 0;
}

/** Fetch real road-following geometry from OSRM for a waypoint sequence (RDP-simplified to hug every curve) */
export async function fetchOsrmRoute(
  waypoints: LatLng[],
  maxPoints = MAX_POINTS_PER_CORRIDOR
): Promise<LatLng[] | null> {
  if (waypoints.length < 2) return null;
  const coords = waypoints.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const url = `${config.osrmBaseUrl}/route/v1/driving/${coords}?overview=full&geometries=geojson`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': config.geoUserAgent },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      code?: string;
      routes?: { geometry?: { coordinates?: [number, number][] } }[];
    };
    const rawCoords = json?.routes?.[0]?.geometry?.coordinates;
    if (!Array.isArray(rawCoords) || rawCoords.length < 2) return null;
    const pts = rawCoords.map(([lng, lat]) => ({
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
    }));
    return capPoints(rdpSimplify(pts, RDP_EPSILON_METERS), maxPoints);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface CacheFileShape {
  __version?: number;
  routes?: Record<string, LatLng[]>;
}

function readCacheFile(): Record<string, LatLng[]> {
  try {
    if (!fs.existsSync(CACHE_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) as CacheFileShape;
    // Invalidate legacy v1 uniform-downsampled cache that cut across city buildings
    if (parsed?.__version !== CACHE_VERSION || !parsed?.routes) return {};
    return parsed.routes;
  } catch {
    return {};
  }
}

function writeCacheFile(routes: Record<string, LatLng[]>) {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    const tmp = `${CACHE_FILE}.${process.pid}.tmp`;
    const payload: CacheFileShape = { __version: CACHE_VERSION, routes };
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, CACHE_FILE);
  } catch (err) {
    console.warn('[VandeTrack Routing] Could not write corridors cache:', err instanceof Error ? err.message : err);
  }
}

/** Load real road-following polylines for all corridors (v2 RDP disk cache first, then OSRM fetch) */
export async function loadRealRoadCorridors(corridors: Record<string, LatLng[]>): Promise<Map<string, RoadPolyline>> {
  const diskCache = readCacheFile();
  let cacheDirty = false;

  for (const [key, fallbackPts] of Object.entries(corridors)) {
    const fromDisk = diskCache[key];
    if (Array.isArray(fromDisk) && fromDisk.length >= 20) {
      cachedRoutes.set(key, buildRoadPolyline(fromDisk, 'OSRM'));
      continue;
    }

    const osrmPts = await fetchOsrmRoute(fallbackPts);
    if (osrmPts && osrmPts.length >= 20) {
      diskCache[key] = osrmPts;
      cacheDirty = true;
      cachedRoutes.set(key, buildRoadPolyline(osrmPts, 'OSRM'));
      console.log(`[VandeTrack Routing] Loaded high-precision road geometry for "${key}" (${osrmPts.length} pts)`);
    } else {
      cachedRoutes.set(key, buildRoadPolyline(fallbackPts, 'FALLBACK'));
      console.warn(`[VandeTrack Routing] OSRM unavailable for "${key}", using coarse waypoints.`);
    }
  }

  if (cacheDirty) writeCacheFile(diskCache);
  return cachedRoutes;
}

export function getCachedRoadRoute(key: string): RoadPolyline | undefined {
  return cachedRoutes.get(key);
}

/**
 * Snap a single raw GPS coordinate onto the nearest real drivable road (OSRM nearest API).
 * Only returns snapped coords if within `maxSnapDistanceM` (avoids pulling yard/off-road vehicles).
 */
export async function snapPointToRoad(
  lat: number,
  lng: number,
  maxSnapDistanceM = 60
): Promise<{ snapped: boolean; lat: number; lng: number; distanceM: number; roadName?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const url = `${config.osrmBaseUrl}/nearest/v1/driving/${lng.toFixed(6)},${lat.toFixed(6)}?number=1`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': config.geoUserAgent },
    });
    if (!res.ok) return { snapped: false, lat, lng, distanceM: 0 };
    const json = (await res.json()) as {
      waypoints?: { location?: [number, number]; distance?: number; name?: string }[];
    };
    const wp = json?.waypoints?.[0];
    if (!wp?.location) return { snapped: false, lat, lng, distanceM: 0 };
    const dist = Math.round(wp.distance ?? 0);
    if (dist <= maxSnapDistanceM) {
      return {
        snapped: true,
        lat: Number(wp.location[1].toFixed(6)),
        lng: Number(wp.location[0].toFixed(6)),
        distanceM: dist,
        roadName: wp.name || undefined,
      };
    }
    return { snapped: false, lat, lng, distanceM: dist, roadName: wp.name || undefined };
  } catch {
    return { snapped: false, lat, lng, distanceM: 0 };
  } finally {
    clearTimeout(timer);
  }
}
