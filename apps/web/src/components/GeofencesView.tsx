'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type LType from 'leaflet';
import {
  Car,
  ChevronDown,
  Crosshair,
  Download,
  Gauge,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  Search,
  Trash2,
  Undo2,
  Upload,
  Waypoints,
  X,
} from 'lucide-react';
import type { Geofence, LatLng, Poi, Vehicle } from '@/lib/types';
import { apiFetch } from '@/lib/api';
import { exportTextFile } from '@/lib/nativeBridge';

const EARTH_RADIUS_M = 6371000;

function haversineMeters(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

function pointInPolygon(pt: LatLng, poly: LatLng[]): boolean {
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

function distanceToSegmentMeters(pt: LatLng, a: LatLng, b: LatLng): number {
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
  return haversineMeters(pt, { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) });
}

function isValidCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
  );
}

function isInsideGeofenceClient(pt: LatLng, fence: Geofence): boolean {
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
  for (let i = 0; i < fence.points.length; i++) {
    const a = fence.points[i];
    const b = fence.points[(i + 1) % fence.points.length];
    if (distanceToSegmentMeters(pt, a, b) <= tol) return true;
  }
  return false;
}

function getFocusZoomForGeofence(gf: Geofence): number {
  if (gf.shape === 'CORRIDOR') return 9;
  if (gf.shape !== 'CIRCLE') return 13;
  if (gf.radiusM <= 500) return 15;
  if (gf.radiusM <= 2000) return 14;
  if (gf.radiusM <= 6000) return 12;
  return 10;
}

function csvCell(val: unknown): string {
  const raw = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function countKmlCoords(kmlText: string): number {
  const match = kmlText.match(/<coordinates[^>]*>([\s\S]*?)<\/coordinates>/i);
  if (!match) return 0;
  const tokens = match[1].trim().split(/\s+/);
  let valid = 0;
  for (const token of tokens) {
    const parts = token.split(',').map((n) => Number(n));
    if (parts.length >= 2 && isValidCoord(parts[1], parts[0])) valid += 1;
  }
  return valid;
}

function GeofenceDrawMap({
  shape,
  center,
  radiusM = 1000,
  toleranceM = 100,
  color = '#0e7a3d',
  points,
  onPickCenter,
  onAddPoint,
  onUndo,
  onClear,
}: {
  shape: string;
  center: LatLng;
  radiusM?: number;
  toleranceM?: number;
  color?: string;
  points: LatLng[];
  onPickCenter?: (pt: LatLng) => void;
  onAddPoint?: (pt: LatLng) => void;
  onUndo?: () => void;
  onClear?: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const layerRef = useRef<LType.LayerGroup | null>(null);
  const shapeRef = useRef(shape);
  shapeRef.current = shape;
  const onAddRef = useRef(onAddPoint);
  onAddRef.current = onAddPoint;
  const onPickCenterRef = useRef(onPickCenter);
  onPickCenterRef.current = onPickCenter;

  const isSinglePinMode = shape === 'CIRCLE' || shape === 'POI';

  useEffect(() => {
    let mounted = true;
    let observer: ResizeObserver | null = null;
    (async () => {
      if (!ref.current || mapRef.current) return;
      const L = (await import('leaflet')).default;
      if (!mounted || !ref.current) return;
      const startLat = isValidCoord(center.lat, center.lng) ? center.lat : 26.9124;
      const startLng = isValidCoord(center.lat, center.lng) ? center.lng : 75.7873;
      const map = L.map(ref.current, {
        center: [startLat, startLng],
        zoom: shape === 'POI' ? 14 : 12,
        minZoom: 4,
        maxZoom: 19,
        maxBounds: [
          [-60, -180],
          [85, 180],
        ],
        maxBoundsViscosity: 1.0,
      });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        noWrap: true,
        bounds: [
          [-85, -180],
          [85, 180],
        ],
        attribution: '© OSM',
      }).addTo(map);
      layerRef.current = L.layerGroup().addTo(map);
      map.on('click', (ev) => {
        const pt = { lat: Number(ev.latlng.lat.toFixed(6)), lng: Number(ev.latlng.lng.toFixed(6)) };
        if (shapeRef.current === 'CIRCLE' || shapeRef.current === 'POI') {
          onPickCenterRef.current?.(pt);
        } else {
          onAddRef.current?.(pt);
        }
      });
      mapRef.current = map;
      observer = new ResizeObserver(() => map.invalidateSize());
      observer.observe(ref.current);
      setTimeout(() => map.invalidateSize(), 150);
    })();
    return () => {
      mounted = false;
      observer?.disconnect();
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-center map when the user picks a new address/coordinate
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isValidCoord(center.lat, center.lng)) return;
    if (isSinglePinMode || points.length === 0) {
      map.setView([center.lat, center.lng], map.getZoom(), { animate: true });
    }
  }, [center.lat, center.lng, isSinglePinMode, points.length]);

  useEffect(() => {
    (async () => {
      const group = layerRef.current;
      if (!group) return;
      const L = (await import('leaflet')).default;
      group.clearLayers();

      if (isSinglePinMode) {
        if (!isValidCoord(center.lat, center.lng)) return;
        const primaryRadius = shape === 'POI' ? Math.max(25, toleranceM) : Math.max(25, radiusM);
        L.circle([center.lat, center.lng], {
          radius: primaryRadius,
          color,
          fillColor: color,
          fillOpacity: 0.16,
          weight: 2,
        }).addTo(group);
        if (shape === 'CIRCLE' && toleranceM > 0) {
          L.circle([center.lat, center.lng], {
            radius: primaryRadius + toleranceM,
            color,
            fillOpacity: 0,
            weight: 1.5,
            dashArray: '5 5',
            opacity: 0.65,
          }).addTo(group);
        }
        L.circleMarker([center.lat, center.lng], {
          radius: 6,
          color: '#ffffff',
          weight: 2,
          fillColor: color,
          fillOpacity: 1,
        }).addTo(group);
        return;
      }

      points.forEach((p, idx) => {
        L.circleMarker([p.lat, p.lng], {
          radius: 5,
          color: '#0e7a3d',
          fillColor: '#f2790d',
          fillOpacity: 1,
        })
          .bindTooltip(`#${idx + 1}`)
          .addTo(group);
      });
      if (shape === 'CORRIDOR' && points.length >= 2) {
        L.polyline(
          points.map((p) => [p.lat, p.lng] as [number, number]),
          { color: color || '#7c3aed', weight: 4 }
        ).addTo(group);
      } else if (points.length >= 3) {
        L.polygon(
          points.map((p) => [p.lat, p.lng] as [number, number]),
          { color: color || '#0e7a3d', fillOpacity: 0.2 }
        ).addTo(group);
      }
    })();
  }, [points, shape, center.lat, center.lng, radiusM, toleranceM, color, isSinglePinMode]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-bold text-vt-muted">
        <span>
          {isSinglePinMode
            ? shape === 'POI'
              ? `Click map to place POI pin (radius ${Math.max(25, toleranceM)}m)`
              : `Click map to place center · ${(Math.max(25, radiusM) / 1000).toFixed(2)} km + ${toleranceM}m buffer`
            : `Click map to add ${shape.toLowerCase()} vertices (${points.length} added)`}
        </span>
        {!isSinglePinMode && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={points.length === 0}
              onClick={onUndo}
              className="inline-flex items-center gap-0.5 text-vt-ink hover:underline disabled:opacity-40"
            >
              <Undo2 className="h-3 w-3" /> Undo
            </button>
            <button type="button" onClick={onClear} className="text-red-600 hover:underline">
              Clear
            </button>
          </div>
        )}
      </div>
      <div ref={ref} className="relative isolate z-0 h-44 w-full overflow-hidden rounded-xl border border-vt-line" />
      {shape === 'CORRIDOR' && (
        <p className="text-[10px] font-semibold text-vt-green">
          Road corridors automatically snap onto real drivable highways/streets when saved.
        </p>
      )}
    </div>
  );
}

export interface GeofencePrefill {
  lat: number;
  lng: number;
  address?: string;
  suggestedName?: string;
}

interface GeofencesViewProps {
  geofences: Geofence[];
  pois: Poi[];
  vehicles?: Vehicle[];
  prefill?: GeofencePrefill | null;
  onClearPrefill?: () => void;
  onOpenMapPicker?: () => void;
  onFocusOnMap?: (lat: number, lng: number, zoom?: number) => void;
  onCancelCreate?: () => void;
  onCreateGeofence: (payload: Record<string, unknown>) => Promise<void>;
  onUpdateGeofence?: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onDeleteGeofence: (id: string) => Promise<void>;
  onImportKml: (name: string, kmlText: string, category: string) => Promise<void>;
  onCreatePoi: (payload: Record<string, unknown>) => Promise<void>;
  onUpdatePoi?: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onDeletePoi?: (id: string) => Promise<void>;
}

const CATEGORY_INFO: Record<string, { label: string; desc: string; color: string; pillClass: string }> = {
  AREA: {
    label: 'Area',
    desc: 'Entry/exit logging zone',
    color: '#0e7a3d',
    pillClass: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300',
  },
  STAY_IN: {
    label: 'Stay-In',
    desc: 'Alert if vehicle exits',
    color: '#1976d2',
    pillClass: 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300',
  },
  STAY_AWAY: {
    label: 'Stay-Away',
    desc: 'Restricted zone alert',
    color: '#dc2626',
    pillClass: 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300',
  },
  RISKY: {
    label: 'Risky Area',
    desc: 'High-theft / accident alert',
    color: '#f2790d',
    pillClass: 'border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-300',
  },
  CORRIDOR: {
    label: 'Road Corridor',
    desc: 'Route deviation & speed limit',
    color: '#7c3aed',
    pillClass: 'border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-900 dark:bg-purple-950/40 dark:text-purple-300',
  },
};

const POI_CATEGORIES = ['WAREHOUSE', 'DEPOT', 'CLIENT', 'FUEL', 'WORKSHOP', 'SCHOOL', 'TOLL'] as const;

const POI_COLOR: Record<string, string> = {
  WAREHOUSE: '#0e7a3d',
  DEPOT: '#1976d2',
  CLIENT: '#7c3aed',
  FUEL: '#f2790d',
  WORKSHOP: '#b45309',
  SCHOOL: '#0284c7',
  TOLL: '#dc2626',
};

export default function GeofencesView({
  geofences,
  pois,
  vehicles = [],
  prefill,
  onClearPrefill,
  onOpenMapPicker,
  onFocusOnMap,
  onCancelCreate,
  onCreateGeofence,
  onUpdateGeofence,
  onDeleteGeofence,
  onImportKml,
  onCreatePoi,
  onUpdatePoi,
  onDeletePoi,
}: GeofencesViewProps) {
  const [tab, setTab] = useState<'GEOFENCES' | 'POIS'>('GEOFENCES');
  const [showCreate, setShowCreate] = useState(false);
  const [editingGfId, setEditingGfId] = useState<string | null>(null);
  const [showKml, setShowKml] = useState(false);
  const [showPoi, setShowPoi] = useState(false);
  const [editingPoiId, setEditingPoiId] = useState<string | null>(null);

  const [bannerErr, setBannerErr] = useState('');
  const [gfError, setGfError] = useState('');
  const [kmlError, setKmlError] = useState('');
  const [poiError, setPoiError] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [q, setQ] = useState('');
  const [catFilter, setCatFilter] = useState<string>('ALL');
  const [occupiedOnly, setOccupiedOnly] = useState(false);
  const [poiCatFilter, setPoiCatFilter] = useState<string>('ALL');

  // Address geocoding search state
  const [addrQuery, setAddrQuery] = useState('');
  const [addrResults, setAddrResults] = useState<{ displayName: string; lat: number; lng: number }[]>([]);
  const [addrLoading, setAddrLoading] = useState(false);

  const [poiAddrQuery, setPoiAddrQuery] = useState('');
  const [poiAddrResults, setPoiAddrResults] = useState<{ displayName: string; lat: number; lng: number }[]>([]);
  const [poiAddrLoading, setPoiAddrLoading] = useState(false);

  const defaultGfForm = {
    name: '',
    code: '',
    groupName: 'Custom Zones',
    category: 'STAY_IN',
    shape: 'CIRCLE',
    lat: 26.9124,
    lng: 75.7873,
    address: '',
    radiusM: 2500,
    points: [] as LatLng[],
    toleranceM: 100,
    hasSpeedLimit: false,
    speedLimitKmph: 60,
    transitTimeDays: 1,
    isPublic: true,
    color: '#1976d2',
  };
  const [form, setForm] = useState(defaultGfForm);

  const [kmlName, setKmlName] = useState('');
  const [kmlCategory, setKmlCategory] = useState('AREA');
  const [kmlText, setKmlText] = useState('');

  const defaultPoiForm = {
    name: '',
    category: 'WAREHOUSE',
    lat: 26.9124,
    lng: 75.7873,
    toleranceM: 100,
    address: '',
  };
  const [poiForm, setPoiForm] = useState(defaultPoiForm);

  // Live occupancy map recalculated dynamically from Socket.IO vehicle positions (with server fallback)
  const validVehicles = useMemo(
    () => vehicles.filter((v) => isValidCoord(v.telemetry?.lat, v.telemetry?.lng)),
    [vehicles]
  );

  const occupancyByFenceId = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const gf of geofences) {
      if (validVehicles.length > 0) {
        const inside = validVehicles
          .filter((v) => isInsideGeofenceClient({ lat: v.telemetry.lat, lng: v.telemetry.lng }, gf))
          .map((v) => v.regNumber);
        map.set(gf.id, inside);
      } else {
        map.set(gf.id, gf.insideVehicleRegs || []);
      }
    }
    return map;
  }, [geofences, validVehicles]);

  // Executive KPI metrics
  const kpis = useMemo(() => {
    const circleCount = geofences.filter((g) => g.shape === 'CIRCLE').length;
    const polyCount = geofences.filter((g) => g.shape === 'POLYGON' || g.shape === 'RECTANGLE').length;
    const corridorCount = geofences.filter((g) => g.shape === 'CORRIDOR').length;

    const uniqueInsideRegs = new Set<string>();
    let occupiedZones = 0;
    for (const regs of occupancyByFenceId.values()) {
      if (regs.length > 0) occupiedZones += 1;
      for (const r of regs) uniqueInsideRegs.add(r);
    }

    const capped = geofences.filter((g) => typeof g.speedLimitKmph === 'number' && g.speedLimitKmph > 0);
    const speedVals = capped.map((g) => g.speedLimitKmph as number);
    const minSpeed = speedVals.length > 0 ? Math.min(...speedVals) : 0;
    const maxSpeed = speedVals.length > 0 ? Math.max(...speedVals) : 0;

    const totalVisitsToday = pois.reduce((sum, p) => sum + (p.visitsToday || 0), 0);

    return {
      circleCount,
      polyCount,
      corridorCount,
      uniqueInsideCount: uniqueInsideRegs.size,
      occupiedZones,
      speedCappedCount: capped.length,
      minSpeed,
      maxSpeed,
      totalVisitsToday,
    };
  }, [geofences, pois, occupancyByFenceId]);

  const gfCatCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: geofences.length };
    for (const key of Object.keys(CATEGORY_INFO)) {
      counts[key] = geofences.filter((g) => g.category === key).length;
    }
    return counts;
  }, [geofences]);

  const poiCatCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: pois.length };
    for (const key of POI_CATEGORIES) {
      counts[key] = pois.filter((p) => p.category === key).length;
    }
    return counts;
  }, [pois]);

  const kmlDetectedPoints = useMemo(() => countKmlCoords(kmlText), [kmlText]);

  // Auto-open Add GeoFence modal when returning from Map Picker
  useEffect(() => {
    if (!prefill) return;
    setTab('GEOFENCES');
    setEditingGfId(null);
    setForm((prev) => ({
      ...prev,
      lat: Number(prefill.lat.toFixed(6)),
      lng: Number(prefill.lng.toFixed(6)),
      address: prefill.address || prev.address,
      name: prev.name || prefill.suggestedName || '',
    }));
    if (prefill.address) setAddrQuery(prefill.address);
    setAddrResults([]);
    setGfError('');
    setShowCreate(true);
    onClearPrefill?.();
  }, [prefill, onClearPrefill]);

  const handleFindAddress = async (target: 'GF' | 'POI') => {
    const trimmed = (target === 'GF' ? addrQuery : poiAddrQuery).trim();
    if (trimmed.length < 3) {
      if (target === 'GF') setGfError('Enter at least 3 characters of an address to search.');
      else setPoiError('Enter at least 3 characters of an address to search.');
      return;
    }
    if (target === 'GF') {
      setAddrLoading(true);
      setGfError('');
    } else {
      setPoiAddrLoading(true);
      setPoiError('');
    }
    try {
      const res = await apiFetch<{ results: { displayName: string; lat: number; lng: number }[] }>(
        `/api/geo/search?q=${encodeURIComponent(trimmed)}`
      );
      if (target === 'GF') {
        setAddrResults(res.results);
        if (res.results.length === 0) setGfError('No matching location found. Try a broader city/area name.');
      } else {
        setPoiAddrResults(res.results);
        if (res.results.length === 0) setPoiError('No matching location found. Try a broader city/area name.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to search address right now.';
      if (target === 'GF') setGfError(msg);
      else setPoiError(msg);
    } finally {
      if (target === 'GF') setAddrLoading(false);
      else setPoiAddrLoading(false);
    }
  };

  const runDeleteSafe = async (id: string, fn: () => Promise<void>) => {
    setBannerErr('');
    setBusyKey(`del-${id}`);
    try {
      await fn();
      setConfirmDeleteId(null);
    } catch (err) {
      setBannerErr(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setBusyKey(null);
    }
  };

  const openEditGeofence = (gf: Geofence) => {
    setEditingGfId(gf.id);
    setForm({
      name: gf.name,
      code: gf.code,
      groupName: gf.groupName || 'Custom Zones',
      category: gf.category,
      shape: gf.shape,
      lat: gf.center.lat,
      lng: gf.center.lng,
      address: gf.address || '',
      radiusM: gf.radiusM || 1000,
      points: gf.points || [],
      toleranceM: gf.toleranceM ?? 100,
      hasSpeedLimit: typeof gf.speedLimitKmph === 'number' && gf.speedLimitKmph >= 10,
      speedLimitKmph: gf.speedLimitKmph ?? 60,
      transitTimeDays: gf.transitTimeDays ?? 1,
      isPublic: gf.isPublic,
      color: gf.color || '#0e7a3d',
    });
    setAddrQuery(gf.address || '');
    setAddrResults([]);
    setGfError('');
    setShowCreate(true);
  };

  const openEditPoi = (p: Poi) => {
    setEditingPoiId(p.id);
    setPoiForm({
      name: p.name,
      category: p.category,
      lat: p.lat,
      lng: p.lng,
      toleranceM: p.toleranceM,
      address: p.address || '',
    });
    setPoiAddrQuery(p.address || '');
    setPoiAddrResults([]);
    setPoiError('');
    setShowPoi(true);
  };

  const renderDeleteControl = (id: string, label: string, onConfirm: () => Promise<void>) => {
    if (confirmDeleteId === id) {
      return (
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={busyKey === `del-${id}`}
            onClick={() => void runDeleteSafe(id, onConfirm)}
            className="rounded-full bg-red-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
          >
            Confirm
          </button>
          <button
            type="button"
            onClick={() => setConfirmDeleteId(null)}
            className="rounded-full border border-vt-line px-2 py-1 text-[10px] font-bold text-vt-muted hover:text-vt-ink"
          >
            No
          </button>
        </div>
      );
    }
    return (
      <button
        type="button"
        onClick={() => setConfirmDeleteId(id)}
        className="rounded-full p-1.5 text-vt-muted transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
        title={`Delete ${label}`}
        aria-label={`Delete ${label}`}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    );
  };

  const qLower = q.trim().toLowerCase();
  const filteredFences = geofences.filter((g) => {
    if (catFilter !== 'ALL' && g.category !== catFilter) return false;
    if (occupiedOnly && (occupancyByFenceId.get(g.id)?.length || 0) === 0) return false;
    if (!qLower) return true;
    const insideRegs = occupancyByFenceId.get(g.id) || [];
    return (
      g.name.toLowerCase().includes(qLower) ||
      g.code.toLowerCase().includes(qLower) ||
      (g.address || '').toLowerCase().includes(qLower) ||
      (g.groupName || '').toLowerCase().includes(qLower) ||
      insideRegs.some((reg) => reg.toLowerCase().includes(qLower))
    );
  });

  const filteredPois = pois.filter((p) => {
    if (poiCatFilter !== 'ALL' && p.category !== poiCatFilter) return false;
    if (!qLower) return true;
    return (
      p.name.toLowerCase().includes(qLower) ||
      p.category.toLowerCase().includes(qLower) ||
      (p.address || '').toLowerCase().includes(qLower)
    );
  });

  const handleExportCsv = async () => {
    if (tab === 'GEOFENCES') {
      const headers = [
        'Code',
        'Name',
        'Category',
        'Shape',
        'Group',
        'Center Lat',
        'Center Lng',
        'Radius (m)',
        'Vertices',
        'Tolerance (m)',
        'Speed Limit (km/h)',
        'Visibility',
        'Vehicles Inside',
        'Inside Regs',
        'Address',
      ];
      const rows = filteredFences.map((gf) => {
        const regs = occupancyByFenceId.get(gf.id) || [];
        return [
          gf.code,
          gf.name,
          gf.category,
          gf.shape,
          gf.groupName,
          gf.center.lat.toFixed(6),
          gf.center.lng.toFixed(6),
          gf.shape === 'CIRCLE' ? gf.radiusM : 0,
          gf.points.length,
          gf.toleranceM,
          gf.speedLimitKmph ?? '',
          gf.isPublic ? 'Public' : 'Private',
          regs.length,
          regs.join(' | '),
          gf.address,
        ];
      });
      const csv = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n');
      await exportTextFile(`vandetrack-geofences-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
    } else {
      const headers = ['Name', 'Category', 'Lat', 'Lng', 'Tolerance (m)', 'Visits Today', 'Address'];
      const rows = filteredPois.map((p) => [
        p.name,
        p.category,
        p.lat.toFixed(6),
        p.lng.toFixed(6),
        p.toleranceM,
        p.visitsToday,
        p.address,
      ]);
      const csv = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n');
      await exportTextFile(`vandetrack-pois-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 pb-24 pt-4 sm:px-5 md:pb-10">
      {/* Sub-header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-vt-green px-4 py-3.5 text-white shadow-md">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
            <Waypoints className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-base font-bold">GeoFences &amp; POI Studio</h1>
            <p className="text-[11px] opacity-90">
              5 zone categories · Live vehicle occupancy · Circle/Polygon/Corridor · KML &amp; CSV
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onOpenMapPicker && (
            <button
              type="button"
              onClick={onOpenMapPicker}
              className="flex items-center gap-1.5 rounded-full bg-vt-orange px-3.5 py-1.5 text-xs font-bold text-white shadow transition hover:bg-vt-orange2"
            >
              <Crosshair className="h-3.5 w-3.5" /> Pick on Map / Vehicle
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setKmlError('');
              setShowKml(true);
            }}
            className="flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold transition hover:bg-white/25"
          >
            <Upload className="h-3.5 w-3.5" /> KML
          </button>
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold transition hover:bg-white/25"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={() => {
              if (tab === 'GEOFENCES') {
                setEditingGfId(null);
                setForm(defaultGfForm);
                setAddrQuery('');
                setAddrResults([]);
                setGfError('');
                setShowCreate(true);
              } else {
                setEditingPoiId(null);
                setPoiForm(defaultPoiForm);
                setPoiAddrQuery('');
                setPoiAddrResults([]);
                setPoiError('');
                setShowPoi(true);
              }
            }}
            className="flex items-center gap-1.5 rounded-full bg-[#1a1f1c] px-3.5 py-1.5 text-xs font-bold text-white shadow transition hover:bg-black"
          >
            <Plus className="h-3.5 w-3.5" /> {tab === 'GEOFENCES' ? 'Add GeoFence' : 'Add POI'}
          </button>
        </div>
      </div>

      {/* Executive KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="vt-card flex items-center justify-between gap-3 p-3.5">
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Active GeoFences</p>
            <p className="mt-1 font-display text-xl font-extrabold text-vt-ink">{geofences.length}</p>
            <p className="mt-0.5 truncate text-[11px] font-medium text-vt-muted">
              {kpis.circleCount} Circle · {kpis.polyCount} Polygon · {kpis.corridorCount} Corridor
            </p>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-vt-greenSoft text-vt-green">
            <Waypoints className="h-5 w-5" />
          </div>
        </div>

        <div className="vt-card flex items-center justify-between gap-3 p-3.5">
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Vehicles Inside Zones</p>
            <p className="mt-1 font-display text-xl font-extrabold text-vt-green">
              {kpis.uniqueInsideCount}
              <span className="ml-1 text-xs font-bold text-vt-muted">/ {validVehicles.length}</span>
            </p>
            <p className="mt-0.5 truncate text-[11px] font-medium text-vt-muted">
              {kpis.occupiedZones > 0
                ? `Active in ${kpis.occupiedZones} zone${kpis.occupiedZones === 1 ? '' : 's'} live`
                : 'No vehicles inside zones right now'}
            </p>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#1976d2] dark:bg-blue-950/40 dark:text-blue-400">
            <Car className="h-5 w-5" />
          </div>
        </div>

        <div className="vt-card flex items-center justify-between gap-3 p-3.5">
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Speed-Capped Zones</p>
            <p className="mt-1 font-display text-xl font-extrabold text-vt-orange">{kpis.speedCappedCount}</p>
            <p className="mt-0.5 truncate text-[11px] font-medium text-vt-muted">
              {kpis.speedCappedCount > 0
                ? kpis.minSpeed === kpis.maxSpeed
                  ? `Limit set at ${kpis.minSpeed} km/h`
                  : `Limits: ${kpis.minSpeed}–${kpis.maxSpeed} km/h`
                : 'No speed caps enforced'}
            </p>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-vt-orangeSoft text-vt-orange">
            <Gauge className="h-5 w-5" />
          </div>
        </div>

        <div className="vt-card flex items-center justify-between gap-3 p-3.5">
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Saved POIs &amp; Visits</p>
            <p className="mt-1 font-display text-xl font-extrabold text-vt-ink">
              {pois.length}
              <span className="ml-1.5 rounded-full bg-vt-greenSoft px-2 py-0.5 align-middle text-[10px] font-extrabold text-vt-green">
                {kpis.totalVisitsToday} today
              </span>
            </p>
            <p className="mt-0.5 truncate text-[11px] font-medium text-vt-muted">
              Auto-counted on GPS entry (IST reset)
            </p>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-vt-orangeSoft text-vt-orange">
            <MapPin className="h-5 w-5" />
          </div>
        </div>
      </div>

      {/* Tabs, Search & Category Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setTab('GEOFENCES');
              setConfirmDeleteId(null);
              setBannerErr('');
            }}
            className={`rounded-full px-4 py-1.5 text-xs font-bold transition ${
              tab === 'GEOFENCES'
                ? 'bg-vt-green text-white shadow-sm'
                : 'border border-vt-line bg-vt-card text-vt-muted hover:text-vt-ink'
            }`}
          >
            GeoFences ({geofences.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('POIS');
              setConfirmDeleteId(null);
              setBannerErr('');
            }}
            className={`rounded-full px-4 py-1.5 text-xs font-bold transition ${
              tab === 'POIS'
                ? 'bg-vt-green text-white shadow-sm'
                : 'border border-vt-line bg-vt-card text-vt-muted hover:text-vt-ink'
            }`}
          >
            POIs ({pois.length})
          </button>
          {tab === 'GEOFENCES' && (
            <button
              type="button"
              onClick={() => setOccupiedOnly((prev) => !prev)}
              className={`rounded-full px-3 py-1.5 text-[11px] font-bold transition ${
                occupiedOnly
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'border border-vt-line bg-vt-card text-vt-muted hover:text-vt-ink'
              }`}
            >
              Occupied Only ({kpis.occupiedZones})
            </button>
          )}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
          <input
            aria-label={tab === 'GEOFENCES' ? 'Search geofences' : 'Search POIs'}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={
              tab === 'GEOFENCES'
                ? 'Search zone, code, address, or vehicle...'
                : 'Search POI name, category, or address...'
            }
            className="vt-pill-input w-full py-2 pl-8 pr-8 text-xs text-vt-ink"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-vt-muted hover:text-vt-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Category Filter Pills with Live Counts */}
      <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1">
        {tab === 'GEOFENCES'
          ? ['ALL', ...Object.keys(CATEGORY_INFO)].map((c) => {
              const count = gfCatCounts[c] ?? 0;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCatFilter(c)}
                  className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold transition ${
                    catFilter === c
                      ? 'bg-vt-ink text-vt-card shadow-sm'
                      : count === 0
                        ? 'border border-vt-line bg-vt-card text-vt-muted/60 hover:text-vt-ink'
                        : 'border border-vt-line bg-vt-card text-vt-muted hover:text-vt-ink'
                  }`}
                >
                  {c === 'ALL' ? 'All Zones' : CATEGORY_INFO[c].label} ({count})
                </button>
              );
            })
          : ['ALL', ...POI_CATEGORIES].map((c) => {
              const count = poiCatCounts[c] ?? 0;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setPoiCatFilter(c)}
                  className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold transition ${
                    poiCatFilter === c
                      ? 'bg-vt-ink text-vt-card shadow-sm'
                      : count === 0
                        ? 'border border-vt-line bg-vt-card text-vt-muted/60 hover:text-vt-ink'
                        : 'border border-vt-line bg-vt-card text-vt-muted hover:text-vt-ink'
                  }`}
                >
                  {c === 'ALL' ? 'All POIs' : c} ({count})
                </button>
              );
            })}
      </div>

      {bannerErr && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
        >
          <span>{bannerErr}</span>
          <button type="button" onClick={() => setBannerErr('')} aria-label="Dismiss error">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Geofence Cards */}
      {tab === 'GEOFENCES' ? (
        filteredFences.length === 0 ? (
          <div className="vt-card p-8 text-center text-xs text-vt-muted">
            {geofences.length === 0
              ? 'No geofences created yet. Click "Add GeoFence" or "Pick on Map / Vehicle" to draw your first zone.'
              : 'No geofences match your current search or filter.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredFences.map((gf) => {
              const insideRegs = occupancyByFenceId.get(gf.id) || [];
              const catMeta = CATEGORY_INFO[gf.category] || CATEGORY_INFO.AREA;
              const coordOk = isValidCoord(gf.center?.lat, gf.center?.lng);
              return (
                <div
                  key={gf.id}
                  className="vt-card flex flex-col justify-between gap-3 p-4 transition hover:border-vt-green/50"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <div
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-display text-xs font-extrabold text-white shadow"
                        style={{ backgroundColor: gf.color }}
                      >
                        {gf.badge}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-bold text-vt-ink">{gf.name}</span>
                          {gf.code && (
                            <span className="rounded bg-vt-surface2 px-1.5 py-0.5 font-mono text-[10px] font-bold text-vt-muted">
                              {gf.code}
                            </span>
                          )}
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${catMeta.pillClass}`}>
                            {catMeta.label}
                          </span>
                          <span
                            title={
                              insideRegs.length > 0
                                ? `Inside now: ${insideRegs.join(', ')}`
                                : 'No vehicles currently inside this zone'
                            }
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              insideRegs.length > 0
                                ? 'bg-vt-greenSoft text-vt-green'
                                : 'bg-vt-surface2 text-vt-muted'
                            }`}
                          >
                            <Car className="h-3 w-3" />
                            {insideRegs.length} inside
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs text-vt-muted">{gf.address || 'Custom Geofence Boundary'}</p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {onFocusOnMap && coordOk && (
                        <button
                          type="button"
                          onClick={() => onFocusOnMap(gf.center.lat, gf.center.lng, getFocusZoomForGeofence(gf))}
                          className="inline-flex items-center gap-1 rounded-full border border-vt-line bg-vt-surface2 px-2.5 py-1 text-[10px] font-bold text-vt-ink transition hover:border-vt-green hover:text-vt-green"
                          title={`Locate ${gf.name} on Live Map`}
                        >
                          <Navigation className="h-3 w-3" /> Map
                        </button>
                      )}
                      {onUpdateGeofence && (
                        <button
                          type="button"
                          onClick={() => openEditGeofence(gf)}
                          className="rounded-full p-1.5 text-vt-muted transition hover:bg-vt-surface2 hover:text-vt-ink"
                          title={`Edit ${gf.name}`}
                          aria-label={`Edit ${gf.name}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {renderDeleteControl(gf.id, gf.name, () => onDeleteGeofence(gf.id))}
                    </div>
                  </div>

                  {/* Live occupied vehicle chips when present */}
                  {insideRegs.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-vt-greenSoft/60 px-2.5 py-1.5 text-[10px] font-bold text-vt-green">
                      <span className="uppercase tracking-wider opacity-80">Inside Now:</span>
                      {insideRegs.slice(0, 4).map((reg) => (
                        <span
                          key={reg}
                          className="rounded-md bg-vt-card px-1.5 py-0.5 font-mono text-[10px] font-bold text-vt-ink shadow-sm"
                        >
                          {reg}
                        </span>
                      ))}
                      {insideRegs.length > 4 && <span>+{insideRegs.length - 4} more</span>}
                    </div>
                  )}

                  {/* Metadata footer */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-vt-line/70 pt-2.5 text-[11px] font-semibold">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-[#1976d2] dark:text-blue-400">
                        {gf.shape === 'CIRCLE'
                          ? `${(gf.radiusM / 1000).toFixed(2)} km radius`
                          : `${gf.shape} (${gf.points.length} pts)`}
                      </span>
                      <span className="text-vt-muted">· Tol: {gf.toleranceM}m</span>
                      {gf.speedLimitKmph ? (
                        <span className="text-vt-orange">· Max {gf.speedLimitKmph} km/h</span>
                      ) : (
                        <span className="text-vt-muted/70">· No speed cap</span>
                      )}
                      <span className="text-vt-muted">· {gf.isPublic ? 'Public' : 'Private'}</span>
                    </div>
                    {coordOk && (
                      <span className="font-mono text-[10px] font-normal text-vt-muted">
                        {gf.center.lat.toFixed(4)}, {gf.center.lng.toFixed(4)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : filteredPois.length === 0 ? (
        <div className="vt-card p-8 text-center text-xs text-vt-muted">
          {pois.length === 0
            ? 'No POIs saved yet. Click "Add POI" to save depots, fuel stations, or client sites.'
            : 'No POIs match your current search or category filter.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredPois.map((p) => {
            const color = POI_COLOR[p.category] || '#f2790d';
            const coordOk = isValidCoord(p.lat, p.lng);
            return (
              <div
                key={p.id}
                className="vt-card flex flex-col justify-between gap-3 p-4 transition hover:border-vt-green/50"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white shadow"
                      style={{ backgroundColor: color }}
                    >
                      <MapPin className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-bold text-vt-ink">{p.name}</span>
                        <span className="rounded-full border border-vt-line bg-vt-surface2 px-2 py-0.5 text-[10px] font-bold text-vt-muted">
                          {p.category}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            p.visitsToday > 0
                              ? 'bg-vt-greenSoft text-vt-green'
                              : 'bg-vt-surface2 text-vt-muted'
                          }`}
                        >
                          {p.visitsToday} {p.visitsToday === 1 ? 'visit' : 'visits'} today
                        </span>
                      </div>
                      <p className="mt-1 truncate text-xs text-vt-muted">{p.address || 'Saved landmark'}</p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {onFocusOnMap && coordOk && (
                      <button
                        type="button"
                        onClick={() => onFocusOnMap(p.lat, p.lng, 15)}
                        className="inline-flex items-center gap-1 rounded-full border border-vt-line bg-vt-surface2 px-2.5 py-1 text-[10px] font-bold text-vt-ink transition hover:border-vt-green hover:text-vt-green"
                        title={`Locate ${p.name} on Live Map`}
                      >
                        <Navigation className="h-3 w-3" /> Map
                      </button>
                    )}
                    {onUpdatePoi && (
                      <button
                        type="button"
                        onClick={() => openEditPoi(p)}
                        className="rounded-full p-1.5 text-vt-muted transition hover:bg-vt-surface2 hover:text-vt-ink"
                        title={`Edit ${p.name}`}
                        aria-label={`Edit ${p.name}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {onDeletePoi && renderDeleteControl(p.id, p.name, () => onDeletePoi(p.id))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-vt-line/70 pt-2.5 text-[11px] font-semibold">
                  <span className="text-vt-muted">Detection Radius / Tolerance: {p.toleranceM}m</span>
                  {coordOk && (
                    <span className="font-mono text-[10px] font-normal text-vt-muted">
                      {p.lat.toFixed(5)}, {p.lng.toFixed(5)}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Geofence Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          onClick={() => {
            setShowCreate(false);
            setEditingGfId(null);
            onCancelCreate?.();
          }}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setGfError('');
              if (form.name.trim().length < 2) {
                setGfError('Zone name must be at least 2 characters.');
                return;
              }
              if (form.shape === 'CIRCLE') {
                if (!isValidCoord(form.lat, form.lng)) {
                  setGfError('Enter valid non-zero latitude and longitude coordinates.');
                  return;
                }
                if (!Number.isFinite(form.radiusM) || form.radiusM < 25 || form.radiusM > 200_000) {
                  setGfError('Circle radius must be between 25m and 200,000m.');
                  return;
                }
              }
              if ((form.shape === 'POLYGON' || form.shape === 'RECTANGLE') && form.points.length < 3) {
                setGfError(`Click the map to add at least 3 points for a ${form.shape.toLowerCase()}.`);
                return;
              }
              if (form.shape === 'CORRIDOR' && form.points.length < 2) {
                setGfError('Click the map to add at least 2 route points for a corridor.');
                return;
              }
              if (form.hasSpeedLimit && (!Number.isFinite(form.speedLimitKmph) || form.speedLimitKmph < 10 || form.speedLimitKmph > 200)) {
                setGfError('Speed limit must be between 10 and 200 km/h.');
                return;
              }
              setBusyKey('save-gf');
              try {
                const payload: Record<string, unknown> = {
                  name: form.name.trim(),
                  code: form.code.trim(),
                  groupName: form.groupName.trim() || 'Custom Zones',
                  category: form.category,
                  shape: form.shape,
                  center: { lat: Number(form.lat), lng: Number(form.lng) },
                  address: form.address.trim(),
                  radiusM: form.shape === 'CIRCLE' ? Number(form.radiusM) : 0,
                  points: form.shape === 'CIRCLE' ? [] : form.points,
                  toleranceM: Number(form.toleranceM),
                  transitTimeDays: Number(form.transitTimeDays) || 1,
                  isPublic: form.isPublic,
                  color: form.color,
                  speedLimitKmph: form.hasSpeedLimit
                    ? Number(form.speedLimitKmph)
                    : editingGfId
                      ? null
                      : undefined,
                };
                if (editingGfId && onUpdateGeofence) {
                  await onUpdateGeofence(editingGfId, payload);
                } else {
                  await onCreateGeofence(payload);
                }
                setForm(defaultGfForm);
                setAddrQuery('');
                setAddrResults([]);
                setEditingGfId(null);
                setShowCreate(false);
              } catch (err) {
                setGfError(err instanceof Error ? err.message : 'Failed to save geofence');
              } finally {
                setBusyKey(null);
              }
            }}
            className="vt-card max-h-[92vh] w-full max-w-xl space-y-3.5 overflow-y-auto p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-vt-line pb-2.5">
              <div>
                <h3 className="font-display text-base font-bold text-vt-ink">
                  {editingGfId ? 'Edit GeoFence Zone' : 'Create GeoFence Zone'}
                </h3>
                <p className="text-[11px] text-vt-muted">
                  Search an address, click the map preview, or pick a vehicle&apos;s live location.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close geofence modal"
                onClick={() => {
                  setShowCreate(false);
                  setEditingGfId(null);
                  onCancelCreate?.();
                }}
              >
                <X className="h-5 w-5 text-vt-muted" />
              </button>
            </div>

            {/* Address Search + Map Picker */}
            <div className="space-y-2 rounded-xl border border-vt-line bg-vt-surface2 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-vt-ink">Find Location by Address</span>
                {onOpenMapPicker && !editingGfId && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreate(false);
                      onOpenMapPicker();
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-vt-orange px-2.5 py-1 text-[10px] font-bold text-white hover:bg-vt-orange2"
                  >
                    <Crosshair className="h-3 w-3" /> Open Map / Filter Vehicle
                  </button>
                )}
              </div>
              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                  <input
                    aria-label="Search address for geofence"
                    value={addrQuery}
                    onChange={(e) => setAddrQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleFindAddress('GF');
                      }
                    }}
                    placeholder="Type address, landmark, or city..."
                    className="vt-pill-input w-full py-1.5 pl-8 pr-3 text-xs text-vt-ink"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleFindAddress('GF')}
                  disabled={addrLoading}
                  className="rounded-full bg-vt-green px-3.5 py-1.5 text-xs font-bold text-white disabled:opacity-60"
                >
                  {addrLoading ? '...' : 'Find'}
                </button>
              </div>
              {addrResults.length > 0 && (
                <div className="max-h-36 divide-y divide-vt-line overflow-y-auto rounded-lg border border-vt-line bg-vt-card">
                  {addrResults.map((r, idx) => (
                    <button
                      key={`${r.lat}-${r.lng}-${idx}`}
                      type="button"
                      onClick={() => {
                        const shortName = r.displayName.split(',')[0].trim().slice(0, 40);
                        setForm((prev) => ({
                          ...prev,
                          lat: Number(r.lat.toFixed(6)),
                          lng: Number(r.lng.toFixed(6)),
                          address: r.displayName.slice(0, 120),
                          name: prev.name || shortName,
                        }));
                        setAddrQuery(r.displayName);
                        setAddrResults([]);
                      }}
                      className="flex w-full items-start gap-2 px-2.5 py-2 text-left text-[11px] hover:bg-vt-greenSoft"
                    >
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-vt-orange" />
                      <span className="line-clamp-2 text-vt-ink">{r.displayName}</span>
                    </button>
                  ))}
                </div>
              )}
              {form.address && (
                <p className="truncate text-[10px] font-semibold text-vt-green">
                  Selected: {form.address} ({form.lat.toFixed(5)}, {form.lng.toFixed(5)})
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Zone Name *</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Jaipur Transport Hub"
                  className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Zone Code</label>
                <input
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  placeholder="Auto (e.g. GF-010)"
                  className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Category</label>
                <div className="relative">
                  <select
                    value={form.category}
                    onChange={(e) => {
                      const nextCat = e.target.value;
                      setForm({
                        ...form,
                        category: nextCat,
                        color: CATEGORY_INFO[nextCat]?.color || '#0e7a3d',
                        hasSpeedLimit: nextCat === 'CORRIDOR' ? true : form.hasSpeedLimit,
                      });
                    }}
                    className="vt-pill-input w-full appearance-none py-2 pl-3.5 pr-8 text-xs text-vt-ink"
                  >
                    {Object.entries(CATEGORY_INFO).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label} — {v.desc}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Shape</label>
                <div className="relative">
                  <select
                    value={form.shape}
                    onChange={(e) => setForm({ ...form, shape: e.target.value })}
                    className="vt-pill-input w-full appearance-none py-2 pl-3.5 pr-8 text-xs text-vt-ink"
                  >
                    <option value="CIRCLE">Circle</option>
                    <option value="POLYGON">Polygon</option>
                    <option value="RECTANGLE">Rectangle</option>
                    <option value="CORRIDOR">Corridor / Road Fence</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Latitude *</label>
                <input
                  type="number"
                  step="any"
                  min={-90}
                  max={90}
                  value={form.lat}
                  onChange={(e) => setForm({ ...form, lat: Number(e.target.value) })}
                  className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Longitude *</label>
                <input
                  type="number"
                  step="any"
                  min={-180}
                  max={180}
                  value={form.lng}
                  onChange={(e) => setForm({ ...form, lng: Number(e.target.value) })}
                  className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
                />
              </div>

              {form.shape === 'CIRCLE' && (
                <div className="space-y-1">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
                    Radius (meters) *
                  </label>
                  <input
                    type="number"
                    min={25}
                    max={200000}
                    value={form.radiusM}
                    onChange={(e) => setForm({ ...form, radiusM: Number(e.target.value) })}
                    className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Group Name</label>
                <input
                  value={form.groupName}
                  onChange={(e) => setForm({ ...form, groupName: e.target.value })}
                  placeholder="Custom Zones"
                  className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
                  Address / Landmark Label
                </label>
                <input
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  placeholder="Optional human-readable location label"
                  className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
                />
              </div>
            </div>

            {/* Interactive Map Preview (Circle radius preview OR Polygon/Corridor drawing) */}
            <GeofenceDrawMap
              shape={form.shape}
              center={{ lat: form.lat, lng: form.lng }}
              radiusM={form.radiusM}
              toleranceM={form.toleranceM}
              color={form.color}
              points={form.points}
              onPickCenter={(pt) =>
                setForm((prev) => ({
                  ...prev,
                  lat: pt.lat,
                  lng: pt.lng,
                  address: prev.address || `Picked on map (${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)})`,
                }))
              }
              onAddPoint={(pt) => setForm((prev) => ({ ...prev, points: [...prev.points, pt] }))}
              onUndo={() => setForm((prev) => ({ ...prev, points: prev.points.slice(0, -1) }))}
              onClear={() => setForm((prev) => ({ ...prev, points: [] }))}
            />

            {/* Optional Speed Limit Enforcement */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2.5">
              <label className="flex items-center gap-2 text-xs font-bold text-vt-ink">
                <input
                  type="checkbox"
                  checked={form.hasSpeedLimit}
                  onChange={(e) => setForm({ ...form, hasSpeedLimit: e.target.checked })}
                  className="accent-[#0e7a3d]"
                />
                Enforce Zone Speed Limit
              </label>
              {form.hasSpeedLimit ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={10}
                    max={200}
                    aria-label="Speed Limit km/h"
                    value={form.speedLimitKmph}
                    onChange={(e) => setForm({ ...form, speedLimitKmph: Number(e.target.value) })}
                    className="vt-pill-input w-24 px-3 py-1 text-xs font-bold text-vt-ink"
                  />
                  <span className="text-[11px] font-bold text-vt-muted">km/h</span>
                </div>
              ) : (
                <span className="text-[11px] font-semibold text-vt-muted">Off (no zone speed cap)</span>
              )}
            </div>

            <div>
              <div className="flex justify-between text-[11px] font-bold text-vt-muted">
                <span>Tolerance Buffer (Anti-Drift)</span>
                <span className="text-vt-green">{form.toleranceM} meters</span>
              </div>
              <input
                type="range"
                min={0}
                max={500}
                step={25}
                value={form.toleranceM}
                onChange={(e) => setForm({ ...form, toleranceM: Number(e.target.value) })}
                className="w-full accent-[#0e7a3d]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <label className="flex items-center gap-1.5 font-bold text-vt-ink">
                <input
                  type="checkbox"
                  checked={form.isPublic}
                  onChange={(e) => setForm({ ...form, isPublic: e.target.checked })}
                  className="accent-[#0e7a3d]"
                />
                Public (visible to sub-users)
              </label>
              <label className="flex items-center gap-2 font-semibold text-vt-muted">
                <span>Zone Color</span>
                <span className="font-mono text-[11px] text-vt-ink">{form.color}</span>
                <input
                  type="color"
                  value={form.color}
                  onChange={(e) => setForm({ ...form, color: e.target.value })}
                  className="h-6 w-8 cursor-pointer rounded border border-vt-line"
                />
              </label>
            </div>
            {gfError && <p className="text-xs font-bold text-red-600">{gfError}</p>}
            <button
              type="submit"
              disabled={busyKey === 'save-gf'}
              className="w-full rounded-full bg-vt-green py-2.5 text-xs font-bold text-white shadow transition hover:bg-vt-green2 disabled:opacity-50"
            >
              {busyKey === 'save-gf' ? 'Saving...' : editingGfId ? 'Save Changes' : 'Save GeoFence'}
            </button>
          </form>
        </div>
      )}

      {/* KML Import Modal */}
      {showKml && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          onClick={() => setShowKml(false)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setKmlError('');
              if (kmlName.trim().length < 2) {
                setKmlError('Enter a zone name (at least 2 characters).');
                return;
              }
              if (!kmlText.trim() || kmlDetectedPoints < 3) {
                setKmlError('Upload or paste valid KML XML containing at least 3 non-zero polygon coordinates.');
                return;
              }
              setBusyKey('kml');
              try {
                await onImportKml(kmlName.trim(), kmlText, kmlCategory);
                setKmlText('');
                setKmlName('');
                setShowKml(false);
              } catch (err) {
                setKmlError(err instanceof Error ? err.message : 'KML import failed');
              } finally {
                setBusyKey(null);
              }
            }}
            className="vt-card max-h-[90vh] w-full max-w-lg space-y-3.5 overflow-y-auto p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-vt-line pb-2.5">
              <div>
                <h3 className="font-display text-base font-bold text-vt-ink">Import KML Geofence</h3>
                <p className="text-[11px] text-vt-muted">
                  Import polygon zones from Google Earth or GIS tools (.kml / .xml, up to 500 vertices).
                </p>
              </div>
              <button type="button" onClick={() => setShowKml(false)} aria-label="Close KML modal">
                <X className="h-5 w-5 text-vt-muted" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
                  Zone Name *
                </label>
                <input
                  required
                  value={kmlName}
                  onChange={(e) => setKmlName(e.target.value)}
                  placeholder="e.g. Delhi Logistics Park"
                  className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Category</label>
                <div className="relative">
                  <select
                    value={kmlCategory}
                    onChange={(e) => setKmlCategory(e.target.value)}
                    className="vt-pill-input w-full appearance-none py-2 pl-3.5 pr-8 text-xs text-vt-ink"
                  >
                    {Object.entries(CATEGORY_INFO).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                </div>
              </div>
            </div>
            <label className="block cursor-pointer rounded-xl border border-dashed border-vt-line bg-vt-surface2 p-3 text-center text-xs font-semibold text-vt-ink transition hover:border-vt-orange">
              <Upload className="mx-auto mb-1 h-4 w-4 text-vt-orange" />
              <span>Upload .kml / .xml file (max 200 KB)</span>
              <input
                type="file"
                accept=".kml,.xml,application/vnd.google-earth.kml+xml"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.size > 200_000) {
                    setKmlError('File too large (max 200 KB).');
                    return;
                  }
                  const text = await file.text();
                  setKmlText(text);
                  if (!kmlName.trim()) {
                    setKmlName(file.name.replace(/\.(kml|xml)$/i, '').slice(0, 60));
                  }
                  setKmlError('');
                }}
              />
            </label>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
                  KML XML Content *
                </label>
                {kmlText.trim() && (
                  <span
                    className={`text-[10px] font-bold ${
                      kmlDetectedPoints >= 3 ? 'text-vt-green' : 'text-red-600'
                    }`}
                  >
                    {kmlDetectedPoints} valid {kmlDetectedPoints === 1 ? 'vertex' : 'vertices'} detected
                  </span>
                )}
              </div>
              <textarea
                rows={5}
                required
                placeholder="<kml><Polygon><outerBoundaryIs><LinearRing><coordinates>75.78,26.91,0 75.80,26.91,0 75.80,26.93,0</coordinates></LinearRing></outerBoundaryIs></Polygon></kml>"
                value={kmlText}
                onChange={(e) => setKmlText(e.target.value)}
                className="w-full rounded-xl border border-vt-line bg-vt-surface2 p-2.5 font-mono text-[11px] text-vt-ink"
              />
            </div>
            {kmlError && <p className="text-xs font-bold text-red-600">{kmlError}</p>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowKml(false)}
                className="flex-1 rounded-full border border-vt-line py-2 text-xs font-bold text-vt-ink"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyKey === 'kml'}
                className="flex-1 rounded-full bg-vt-orange py-2 text-xs font-bold text-white shadow transition hover:bg-vt-orange2 disabled:opacity-50"
              >
                {busyKey === 'kml' ? 'Importing...' : 'Parse & Import KML'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit POI Modal */}
      {showPoi && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          onClick={() => {
            setShowPoi(false);
            setEditingPoiId(null);
          }}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPoiError('');
              if (poiForm.name.trim().length < 2) {
                setPoiError('POI name must be at least 2 characters.');
                return;
              }
              if (!isValidCoord(Number(poiForm.lat), Number(poiForm.lng))) {
                setPoiError('Enter valid non-zero latitude and longitude coordinates.');
                return;
              }
              setBusyKey('save-poi');
              try {
                const payload = {
                  name: poiForm.name.trim(),
                  category: poiForm.category,
                  lat: Number(poiForm.lat),
                  lng: Number(poiForm.lng),
                  toleranceM: Number(poiForm.toleranceM),
                  address: poiForm.address.trim(),
                };
                if (editingPoiId && onUpdatePoi) {
                  await onUpdatePoi(editingPoiId, payload);
                } else {
                  await onCreatePoi(payload);
                }
                setPoiForm(defaultPoiForm);
                setPoiAddrQuery('');
                setPoiAddrResults([]);
                setEditingPoiId(null);
                setShowPoi(false);
              } catch (err) {
                setPoiError(err instanceof Error ? err.message : 'Failed to save POI');
              } finally {
                setBusyKey(null);
              }
            }}
            className="vt-card max-h-[92vh] w-full max-w-lg space-y-3.5 overflow-y-auto p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-vt-line pb-2.5">
              <div>
                <h3 className="font-display text-base font-bold text-vt-ink">
                  {editingPoiId ? 'Edit Point of Interest (POI)' : 'Add Point of Interest (POI)'}
                </h3>
                <p className="text-[11px] text-vt-muted">
                  Vehicles entering within the detection radius automatically increment Visits Today.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close POI modal"
                onClick={() => {
                  setShowPoi(false);
                  setEditingPoiId(null);
                }}
              >
                <X className="h-5 w-5 text-vt-muted" />
              </button>
            </div>

            <div className="space-y-1.5 rounded-xl border border-vt-line bg-vt-surface2 p-2.5">
              <div className="flex gap-1.5">
                <input
                  aria-label="Search POI address"
                  value={poiAddrQuery}
                  onChange={(e) => setPoiAddrQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleFindAddress('POI');
                    }
                  }}
                  placeholder="Find landmark / address..."
                  className="vt-pill-input flex-1 px-3 py-1.5 text-xs text-vt-ink"
                />
                <button
                  type="button"
                  disabled={poiAddrLoading}
                  onClick={() => void handleFindAddress('POI')}
                  className="rounded-full bg-vt-green px-3.5 py-1.5 text-xs font-bold text-white disabled:opacity-60"
                >
                  {poiAddrLoading ? '...' : 'Find'}
                </button>
              </div>
              {poiAddrResults.length > 0 && (
                <div className="max-h-32 divide-y divide-vt-line overflow-y-auto rounded-lg border border-vt-line bg-vt-card">
                  {poiAddrResults.map((r, idx) => (
                    <button
                      key={`${r.lat}-${r.lng}-${idx}`}
                      type="button"
                      onClick={() => {
                        const shortName = r.displayName.split(',')[0].trim().slice(0, 40);
                        setPoiForm((prev) => ({
                          ...prev,
                          lat: Number(r.lat.toFixed(6)),
                          lng: Number(r.lng.toFixed(6)),
                          address: r.displayName.slice(0, 160),
                          name: prev.name || shortName,
                        }));
                        setPoiAddrQuery(r.displayName);
                        setPoiAddrResults([]);
                      }}
                      className="flex w-full items-start gap-2 px-2.5 py-2 text-left text-[11px] hover:bg-vt-greenSoft"
                    >
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-vt-orange" />
                      <span className="line-clamp-2 text-vt-ink">{r.displayName}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
                  POI Name *
                </label>
                <input
                  required
                  placeholder="e.g. Bhiwadi Fuel Depot"
                  value={poiForm.name}
                  onChange={(e) => setPoiForm({ ...poiForm, name: e.target.value })}
                  className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Category</label>
                <div className="relative">
                  <select
                    value={poiForm.category}
                    onChange={(e) => setPoiForm({ ...poiForm, category: e.target.value })}
                    className="vt-pill-input w-full appearance-none py-2 pl-3.5 pr-8 text-xs text-vt-ink"
                  >
                    {POI_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Latitude *</label>
                <input
                  required
                  type="number"
                  step="any"
                  min={-90}
                  max={90}
                  value={poiForm.lat}
                  onChange={(e) => setPoiForm({ ...poiForm, lat: Number(e.target.value) })}
                  className="vt-pill-input w-full px-3 py-2 text-xs text-vt-ink"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
                  Longitude *
                </label>
                <input
                  required
                  type="number"
                  step="any"
                  min={-180}
                  max={180}
                  value={poiForm.lng}
                  onChange={(e) => setPoiForm({ ...poiForm, lng: Number(e.target.value) })}
                  className="vt-pill-input w-full px-3 py-2 text-xs text-vt-ink"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
                  Radius (m) *
                </label>
                <input
                  required
                  type="number"
                  min={10}
                  max={5000}
                  value={poiForm.toleranceM}
                  onChange={(e) => setPoiForm({ ...poiForm, toleranceM: Number(e.target.value) })}
                  className="vt-pill-input w-full px-3 py-2 text-xs text-vt-ink"
                />
              </div>
            </div>

            {/* Interactive Map Pin & Detection Circle Preview */}
            <GeofenceDrawMap
              shape="POI"
              center={{ lat: poiForm.lat, lng: poiForm.lng }}
              toleranceM={poiForm.toleranceM}
              color={POI_COLOR[poiForm.category] || '#f2790d'}
              points={[]}
              onPickCenter={(pt) =>
                setPoiForm((prev) => ({
                  ...prev,
                  lat: pt.lat,
                  lng: pt.lng,
                  address: prev.address || `Landmark (${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)})`,
                }))
              }
            />

            <div className="space-y-1">
              <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
                Address / Landmark
              </label>
              <input
                placeholder="Address / Landmark"
                value={poiForm.address}
                onChange={(e) => setPoiForm({ ...poiForm, address: e.target.value })}
                className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
              />
            </div>
            {poiError && <p className="text-xs font-bold text-red-600">{poiError}</p>}
            <button
              type="submit"
              disabled={busyKey === 'save-poi'}
              className="w-full rounded-full bg-vt-green py-2.5 text-xs font-bold text-white shadow transition hover:bg-vt-green2 disabled:opacity-50"
            >
              {busyKey === 'save-poi' ? 'Saving...' : editingPoiId ? 'Save Changes' : 'Save POI'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
