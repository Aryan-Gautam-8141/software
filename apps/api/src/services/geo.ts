import type { Geofence, LatLng, Poi } from '../types.js';

const EARTH_RADIUS_M = 6371000;

export function haversineMeters(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function bearingDegrees(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Ray-casting point-in-polygon check (works cleanly before PostGIS is attached) */
export function pointInPolygon(pt: LatLng, poly: LatLng[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].lat;
    const yi = poly[i].lng;
    const xj = poly[j].lat;
    const yj = poly[j].lng;
    const intersect =
      yi > pt.lng !== yj > pt.lng &&
      pt.lat < ((xj - xi) * (pt.lng - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function distanceToSegmentMeters(pt: LatLng, a: LatLng, b: LatLng): number {
  const cosLat = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  const ax = a.lng * cosLat;
  const ay = a.lat;
  const bx = b.lng * cosLat;
  const by = b.lat;
  const px = pt.lng * cosLat;
  const py = pt.lat;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return haversineMeters(pt, a);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const proj: LatLng = { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) };
  return haversineMeters(pt, proj);
}

export function isInsideGeofence(pt: LatLng, fence: Geofence): boolean {
  const tol = fence.toleranceM || 100;
  if (fence.shape === 'CIRCLE') {
    return haversineMeters(pt, fence.center) <= fence.radiusM + tol;
  }
  if (fence.shape === 'CORRIDOR') {
    for (let i = 0; i < fence.points.length - 1; i++) {
      if (distanceToSegmentMeters(pt, fence.points[i], fence.points[i + 1]) <= fence.radiusM + tol) {
        return true;
      }
    }
    return false;
  }
  if (pointInPolygon(pt, fence.points)) return true;
  // Tolerance buffer against edges
  for (let i = 0; i < fence.points.length; i++) {
    const a = fence.points[i];
    const b = fence.points[(i + 1) % fence.points.length];
    if (distanceToSegmentMeters(pt, a, b) <= tol) return true;
  }
  return false;
}

/** Fleettrack-style human-readable geofence-relative address (saves 80%+ geocoding API calls!) */
export function buildGeofenceRelativeLabel(
  pt: LatLng,
  geofences: Geofence[],
  pois: Poi[]
): { label: string; insideFence?: Geofence } {
  for (const fence of geofences) {
    if (isInsideGeofence(pt, fence)) {
      return { label: `Inside GeoFence: ${fence.name}`, insideFence: fence };
    }
  }
  let bestDist = Infinity;
  let bestName = '';
  for (const fence of geofences) {
    const d = haversineMeters(pt, fence.center);
    if (d < bestDist) {
      bestDist = d;
      bestName = `GeoFence: ${fence.name}`;
    }
  }
  for (const poi of pois) {
    const d = haversineMeters(pt, { lat: poi.lat, lng: poi.lng });
    if (d <= poi.toleranceM) {
      return { label: `At POI: ${poi.name}` };
    }
    if (d < bestDist) {
      bestDist = d;
      bestName = poi.name;
    }
  }
  if (bestName && bestDist < 50000) {
    return { label: `${(bestDist / 1000).toFixed(1)} kms from ${bestName}` };
  }
  return { label: `${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)}` };
}

/** Simple KML polygon/point parser so dealers can upload KML geofences directly */
export function parseKmlCoordinates(kmlText: string): LatLng[] {
  const match = kmlText.match(/<coordinates[^>]*>([\s\S]*?)<\/coordinates>/i);
  if (!match) return [];
  const raw = match[1].trim().split(/\s+/);
  const points: LatLng[] = [];
  for (const token of raw) {
    const parts = token.split(',').map((n) => Number(n));
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      points.push({ lng: parts[0], lat: parts[1] });
    }
  }
  return points;
}
