'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type LType from 'leaflet';
import {
  Crosshair,
  Layers,
  LayoutGrid,
  MapPin,
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Satellite,
  Search,
  Tag,
  X,
} from 'lucide-react';
import type { Geofence, Poi, TelemetryPoint, Vehicle } from '@/lib/types';
import { statusColor } from '@/lib/format';

type MapStatusFilter = 'ALL' | 'MOVING' | 'IDLE' | 'PARKED' | 'ALERT';

function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isValidLatLng(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
  );
}

function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * s2 * s2;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function formatStatusLabel(status: Vehicle['status']): string {
  switch (status) {
    case 'MOVING':
      return 'Moving';
    case 'IDLE':
      return 'Idle';
    case 'PARKED':
      return 'Parked';
    case 'NO_DATA':
      return 'No Data';
    case 'EXPIRED':
      return 'Expired';
    case 'DISABLED':
      return 'Disabled';
    default:
      return status;
  }
}

function getSpeedPillDisplay(v: Vehicle): { text: string; bg: string } {
  if (v.immobilized) return { text: 'LOCKED', bg: '#b91c1c' };
  if (v.status === 'NO_DATA') return { text: 'NO DATA', bg: '#dc2626' };
  if (v.status === 'EXPIRED') return { text: 'EXPIRED', bg: '#dc2626' };
  if (v.status === 'DISABLED') return { text: 'DISABLED', bg: '#64748b' };
  const spd = Math.round(v.telemetry.speedKmph || 0);
  const bg = v.status === 'MOVING' ? '#0e7a3d' : v.status === 'IDLE' ? '#f2790d' : '#1976d2';
  return { text: `${spd} km/h`, bg };
}

function isAlertStatus(status: Vehicle['status']): boolean {
  return status === 'NO_DATA' || status === 'EXPIRED' || status === 'DISABLED';
}

function formatIstTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '--:--';
  return dt.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/** Smooth shortest-path heading unwrap so 355° -> 5° turns +10° clockwise instead of spinning -350° */
function unwrapHeading(prevUnwrapped: number | undefined, nextRaw: number): number {
  const target = ((Number.isFinite(nextRaw) ? nextRaw : 0) % 360 + 360) % 360;
  if (prevUnwrapped === undefined) return target;
  const curMod = ((prevUnwrapped % 360) + 360) % 360;
  const delta = ((target - curMod + 540) % 360) - 180;
  return prevUnwrapped + delta;
}

/** Category-specific top-down SVG vehicle silhouette */
function getVehicleSvg(category: Vehicle['category'], color: string, size: number, headingDeg: number): string {
  const wrapStyle = `width:${size}px;height:${size}px;transform:rotate(${headingDeg}deg);transition:transform 0.55s ease-out;filter:drop-shadow(0 2px 3px rgba(0,0,0,0.45));will-change:transform;`;
  if (category === 'TRUCK' || category === 'TEMP_VAN') {
    return `<svg data-vt-svg="1" style="${wrapStyle}" viewBox="0 0 24 24" fill="none">
      <rect data-vt-fill="1" x="6.5" y="2" width="11" height="6.5" rx="2.2" fill="${color}" stroke="#fff" stroke-width="1.3"/>
      <rect x="8" y="3.3" width="8" height="2.4" rx="0.8" fill="#fff" fill-opacity="0.85"/>
      <rect data-vt-fill="1" x="5.5" y="9" width="13" height="12.5" rx="1.6" fill="${color}" fill-opacity="0.92" stroke="#fff" stroke-width="1.3"/>
      <line x1="8" y1="12" x2="16" y2="12" stroke="#fff" stroke-opacity="0.55" stroke-width="1"/>
      <line x1="8" y1="15.5" x2="16" y2="15.5" stroke="#fff" stroke-opacity="0.55" stroke-width="1"/>
    </svg>`;
  }
  if (category === 'BUS' || category === 'SCHOOL_BUS' || category === 'EV') {
    return `<svg data-vt-svg="1" style="${wrapStyle}" viewBox="0 0 24 24" fill="none">
      <rect data-vt-fill="1" x="6" y="1.8" width="12" height="20.4" rx="3" fill="${color}" stroke="#fff" stroke-width="1.3"/>
      <rect x="7.8" y="3.4" width="8.4" height="3.2" rx="1" fill="#fff" fill-opacity="0.88"/>
      <rect x="8.2" y="9" width="7.6" height="4" rx="0.8" fill="#fff" fill-opacity="0.35"/>
      <rect x="8.2" y="14.5" width="7.6" height="4" rx="0.8" fill="#fff" fill-opacity="0.35"/>
    </svg>`;
  }
  if (category === 'BIKE') {
    return `<svg data-vt-svg="1" style="${wrapStyle}" viewBox="0 0 24 24" fill="none">
      <rect data-vt-fill="1" x="10" y="2.5" width="4" height="19" rx="2" fill="${color}" stroke="#fff" stroke-width="1.3"/>
      <line x1="6.5" y1="7.5" x2="17.5" y2="7.5" stroke="#fff" stroke-width="2" stroke-linecap="round"/>
      <circle cx="12" cy="11.5" r="2.2" fill="#fff" fill-opacity="0.9"/>
    </svg>`;
  }
  return `<svg data-vt-svg="1" style="${wrapStyle}" viewBox="0 0 24 24" fill="none">
    <rect data-vt-fill="1" x="6.5" y="2.5" width="11" height="19" rx="4" fill="${color}" stroke="#fff" stroke-width="1.3"/>
    <rect x="8.2" y="6" width="7.6" height="3.5" rx="1" fill="#fff" fill-opacity="0.88"/>
    <rect x="8.5" y="14.8" width="7" height="2.6" rx="0.8" fill="#fff" fill-opacity="0.72"/>
  </svg>`;
}

/**
 * Road-centered marker HTML:
 * The outer anchor is the exact center of the SVG vehicle silhouette, while
 * SPEED/STATUS pill (ABOVE) and IND plate (BELOW) are positioned absolutely so the
 * vehicle ALWAYS sits dead-center on the road GPS coordinate regardless of labels!
 */
function buildVehicleMarkerHtml(
  v: Vehicle,
  isSelected: boolean,
  showLabels: boolean,
  headingDeg: number
): string {
  const col = statusColor(v.status);
  const size = isSelected ? 36 : 30;
  const isCommercial = v.category !== 'CAR' && v.category !== 'BIKE';
  const plateBg = isCommercial ? '#F5C518' : '#FFFFFF';
  const pill = getSpeedPillDisplay(v);
  const shouldShow = showLabels || isSelected;
  const isAlert = v.status === 'NO_DATA' || v.status === 'EXPIRED' || v.immobilized;
  const alertRing = `<span data-vt-pulse="1" style="display:${isAlert ? 'block' : 'none'};position:absolute;inset:-5px;border-radius:999px;border:2px solid #dc2626;animation:vtPulse 1.6s ease-out infinite;pointer-events:none"></span>`;
  const selRing = isSelected ? `box-shadow:0 0 0 4px rgba(25,118,210,0.45);border-radius:999px;` : '';

  return `
    <div style="position:relative;width:${size}px;height:${size}px;transform:translate(-50%,-50%);display:flex;align-items:center;justify-content:center;pointer-events:auto;cursor:pointer;${selRing}" data-vt-root="1">
      <div data-vt-spd="1" style="display:${shouldShow ? 'block' : 'none'};position:absolute;bottom:100%;left:50%;transform:translateX(-50%);margin-bottom:3px;white-space:nowrap;border-radius:999px;background:${pill.bg};color:#fff;padding:1px 6px;font-size:10px;font-weight:800;line-height:1.25;border:1.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.32)">${escapeHtml(pill.text)}</div>
      ${alertRing}
      ${getVehicleSvg(v.category, col, size, headingDeg)}
      <div data-vt-plate="1" style="display:${shouldShow ? 'inline-flex' : 'none'};position:absolute;top:100%;left:50%;transform:translateX(-50%);margin-top:3px;align-items:stretch;overflow:hidden;white-space:nowrap;border-radius:4px;border:1.5px solid #151515;background:${plateBg};box-shadow:0 2px 6px rgba(0,0,0,0.3)">
        <span style="display:flex;align-items:center;background:#1F4FA3;color:#fff;font-size:6px;font-weight:800;padding:0 2px;letter-spacing:0.03em">IND</span>
        <span data-vt-reg="1" style="color:#141414;font-size:9.5px;font-weight:800;padding:1px 4px;letter-spacing:0.04em;line-height:1.2">${escapeHtml(v.regNumber)}</span>
      </div>
    </div>
  `;
}

/** Patch marker DOM in-place (zero teardown -> smooth CSS rotation, steady pulse ring & no tooltip flicker!) */
function patchMarkerDom(
  el: HTMLElement | undefined,
  v: Vehicle,
  isSelected: boolean,
  showLabels: boolean,
  headingDeg: number
): boolean {
  if (!el) return false;
  const root = el.querySelector<HTMLElement>('[data-vt-root]');
  const svg = el.querySelector<SVGElement>('[data-vt-svg]');
  const spdEl = el.querySelector<HTMLElement>('[data-vt-spd]');
  const plateEl = el.querySelector<HTMLElement>('[data-vt-plate]');
  const regEl = el.querySelector<HTMLElement>('[data-vt-reg]');
  const pulseEl = el.querySelector<HTMLElement>('[data-vt-pulse]');
  if (!root || !svg || !spdEl || !plateEl || !regEl || !pulseEl) return false;

  const col = statusColor(v.status);
  const pill = getSpeedPillDisplay(v);
  const shouldShow = showLabels || isSelected;
  const isAlert = v.status === 'NO_DATA' || v.status === 'EXPIRED' || v.immobilized;

  svg.style.transform = `rotate(${headingDeg}deg)`;
  el.querySelectorAll<SVGElement>('[data-vt-fill]').forEach((node) => node.setAttribute('fill', col));

  spdEl.textContent = pill.text;
  spdEl.style.background = pill.bg;
  spdEl.style.display = shouldShow ? 'block' : 'none';

  regEl.textContent = v.regNumber;
  plateEl.style.display = shouldShow ? 'inline-flex' : 'none';

  pulseEl.style.display = isAlert ? 'block' : 'none';
  root.style.boxShadow = isSelected ? '0 0 0 4px rgba(25,118,210,0.45)' : '';
  return true;
}

interface GlideAnim {
  fromLat: number;
  fromLng: number;
  toLat: number;
  toLng: number;
  startMs: number;
  durationMs: number;
}

interface MarkerMeta {
  category: Vehicle['category'];
  isSelected: boolean;
  showLabels: boolean;
}

export interface SavedMapView {
  lat: number;
  lng: number;
  zoom: number;
}

interface LiveMapProps {
  vehicles: Vehicle[];
  geofences: Geofence[];
  pois: Poi[];
  selectedId?: string | null;
  onSelectVehicle?: (v: Vehicle) => void;
  playbackVehicle?: Vehicle | null;
  onClosePlayback?: () => void;
  onRefreshPing?: (vehicleId?: string) => void | Promise<void>;
  geofencePickerMode?: boolean;
  onStartQuickGeofence?: () => void;
  onCancelGeofencePicker?: () => void;
  onPickGeofenceLocation?: (
    loc: { lat: number; lng: number; address?: string; suggestedName?: string },
    mapView: SavedMapView
  ) => void;
  restoreView?: SavedMapView | null;
  onRestoredView?: () => void;
  locateTrigger?: number;
  dark: boolean;
  heightClass?: string;
}

export default function LiveMap({
  vehicles,
  geofences,
  pois,
  selectedId,
  onSelectVehicle,
  playbackVehicle,
  onClosePlayback,
  onRefreshPing,
  geofencePickerMode = false,
  onStartQuickGeofence,
  onCancelGeofencePicker,
  onPickGeofenceLocation,
  restoreView,
  onRestoredView,
  locateTrigger = 0,
  dark,
  heightClass = 'h-[calc(100vh-140px)]',
}: LiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const leafletRef = useRef<typeof LType | null>(null);
  const tileLayerRef = useRef<LType.TileLayer | null>(null);
  const layerGroupRef = useRef<LType.LayerGroup | null>(null);
  const geoGroupRef = useRef<LType.LayerGroup | null>(null);
  const playbackGroupRef = useRef<LType.LayerGroup | null>(null);
  const playbackScrubMarkerRef = useRef<LType.Marker | null>(null);
  const playbackFittedIdRef = useRef<string | null>(null);
  const pickerGroupRef = useRef<LType.LayerGroup | null>(null);
  const initialFittedRef = useRef(false);
  const wasClusteredRef = useRef(false);

  // Persistent per-vehicle marker refs for zero-flicker, smooth-gliding movement
  const markerMapRef = useRef<Map<string, LType.Marker>>(new Map());
  const markerMetaRef = useRef<Map<string, MarkerMeta>>(new Map());
  const headingMapRef = useRef<Map<string, number>>(new Map());
  const lastPacketMsRef = useRef<Map<string, number>>(new Map());
  const lastTargetRef = useRef<Map<string, { lat: number; lng: number }>>(new Map());
  const glideMapRef = useRef<Map<string, GlideAnim>>(new Map());
  const rafRef = useRef<number | null>(null);

  // Always point click handlers at freshest state (zero stale closures!)
  const latestVehiclesRef = useRef<Vehicle[]>(vehicles);
  latestVehiclesRef.current = vehicles;
  const onSelectRef = useRef(onSelectVehicle);
  onSelectRef.current = onSelectVehicle;
  const pickerModeRef = useRef(geofencePickerMode);
  pickerModeRef.current = geofencePickerMode;

  const [satellite, setSatellite] = useState(false);
  const [showGeofences, setShowGeofences] = useState(true);
  const [clusterMode, setClusterMode] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [statusFilter, setStatusFilter] = useState<MapStatusFilter>('ALL');
  const [refreshing, setRefreshing] = useState(false);
  const [mapZoom, setMapZoom] = useState(5);
  const [mapMoveRev, setMapMoveRev] = useState(0);
  const [mapReady, setMapReady] = useState(false);

  const [mapSearch, setMapSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);

  const [pickerQuery, setPickerQuery] = useState('');
  const [pickedLoc, setPickedLoc] = useState<{ lat: number; lng: number; address?: string; suggestedName?: string } | null>(null);
  const [quickPinMode, setQuickPinMode] = useState(false);
  const quickPinRef = useRef(quickPinMode);
  quickPinRef.current = quickPinMode;
  const onPickRef = useRef(onPickGeofenceLocation);
  onPickRef.current = onPickGeofenceLocation;

  const getCurrentMapView = (): SavedMapView => {
    const map = mapRef.current;
    if (!map) return { lat: 21.1458, lng: 76.5, zoom: 5 };
    const c = map.getCenter();
    return { lat: Number(c.lat.toFixed(6)), lng: Number(c.lng.toFixed(6)), zoom: map.getZoom() };
  };

  // Status breakdown counts for interactive legend filter pills
  const statusCounts = useMemo(() => {
    let moving = 0;
    let idle = 0;
    let parked = 0;
    let alert = 0;
    for (const v of vehicles) {
      if (v.status === 'MOVING') moving += 1;
      else if (v.status === 'IDLE') idle += 1;
      else if (v.status === 'PARKED') parked += 1;
      else alert += 1;
    }
    return { total: vehicles.length, moving, idle, parked, alert };
  }, [vehicles]);

  // Playback state
  const [playing, setPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState(1);
  const [playIndex, setPlayIndex] = useState(0);

  const playbackPoints: TelemetryPoint[] = useMemo(() => {
    if (!playbackVehicle) return [];
    const src =
      playbackVehicle.playbackHistory.length > 0
        ? playbackVehicle.playbackHistory
        : [playbackVehicle.telemetry];
    return src.filter((p) => isValidLatLng(p.lat, p.lng));
  }, [playbackVehicle]);

  const playbackDistanceKm = useMemo(() => {
    if (playbackPoints.length < 2) return 0;
    let total = 0;
    for (let i = 1; i < playbackPoints.length; i++) {
      const d = haversineKm(
        playbackPoints[i - 1].lat,
        playbackPoints[i - 1].lng,
        playbackPoints[i].lat,
        playbackPoints[i].lng
      );
      if (d > 0.005 && d < 50) total += d;
    }
    return total;
  }, [playbackPoints]);

  useEffect(() => {
    setPlayIndex(0);
    setPlaying(Boolean(playbackVehicle && playbackPoints.length > 1));
  }, [playbackVehicle?.id, playbackPoints.length]);

  useEffect(() => {
    if (!playing || playbackPoints.length < 2) return;
    const ms = Math.max(180, Math.round(950 / playSpeed));
    const timer = setInterval(() => {
      setPlayIndex((prev) => {
        if (prev >= playbackPoints.length - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, ms);
    return () => clearInterval(timer);
  }, [playing, playSpeed, playbackPoints.length]);

  // Escape key cancels quick-pin, search dropdown, or geofence picker cleanly
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (quickPinRef.current) {
        setQuickPinMode(false);
      } else if (pickerModeRef.current) {
        onCancelGeofencePicker?.();
      } else {
        setSearchFocused(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancelGeofencePicker]);

  // Demand-driven requestAnimationFrame glide loop (runs ONLY while active glides exist -> 0% idle CPU!)
  const startGlideLoop = useCallback(() => {
    if (rafRef.current != null || glideMapRef.current.size === 0) return;
    const tick = (nowMs: number) => {
      for (const [id, anim] of glideMapRef.current.entries()) {
        const marker = markerMapRef.current.get(id);
        if (!marker) {
          glideMapRef.current.delete(id);
          continue;
        }
        const elapsed = nowMs - anim.startMs;
        const k = Math.max(0, Math.min(1, elapsed / anim.durationMs));
        const lat = anim.fromLat + (anim.toLat - anim.fromLat) * k;
        const lng = anim.fromLng + (anim.toLng - anim.fromLng) * k;
        marker.setLatLng([lat, lng]);
        if (k >= 1) glideMapRef.current.delete(id);
      }
      if (glideMapRef.current.size > 0) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  // Snap markers immediately when tab returns to foreground
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      glideMapRef.current.clear();
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      for (const v of latestVehiclesRef.current) {
        const m = markerMapRef.current.get(v.id);
        if (m && isValidLatLng(v.telemetry?.lat, v.telemetry?.lng)) {
          m.setLatLng([v.telemetry.lat, v.telemetry.lng]);
          lastTargetRef.current.set(v.id, { lat: v.telemetry.lat, lng: v.telemetry.lng });
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  // Initialize Leaflet safely on client (tile layer managed in dedicated effect to avoid double-fetch)
  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!containerRef.current || mapRef.current) return;
      const L = (await import('leaflet')).default;
      if (!mounted || !containerRef.current) return;
      leafletRef.current = L;

      const map = L.map(containerRef.current, {
        center: [21.2, 78.9],
        zoom: 5,
        minZoom: 4,
        maxZoom: 19,
        maxBounds: [
          [-60, -180],
          [85, 180],
        ],
        maxBoundsViscosity: 1.0,
        worldCopyJump: false,
        zoomControl: false,
      });

      mapRef.current = map;
      geoGroupRef.current = L.layerGroup().addTo(map);
      layerGroupRef.current = L.layerGroup().addTo(map);
      playbackGroupRef.current = L.layerGroup().addTo(map);
      pickerGroupRef.current = L.layerGroup().addTo(map);
      map.on('zoomend', () => setMapZoom(map.getZoom()));
      map.on('moveend', () => setMapMoveRev((n) => n + 1));
      map.on('click', (ev) => {
        const lat = Number(ev.latlng.lat.toFixed(6));
        const lng = Number(ev.latlng.lng.toFixed(6));
        if (quickPinRef.current) {
          setQuickPinMode(false);
          const c = map.getCenter();
          onPickRef.current?.(
            { lat, lng, address: `Picked on map (${lat.toFixed(5)}, ${lng.toFixed(5)})` },
            { lat: Number(c.lat.toFixed(6)), lng: Number(c.lng.toFixed(6)), zoom: map.getZoom() }
          );
          return;
        }
        if (!pickerModeRef.current) return;
        setPickedLoc({
          lat,
          lng,
          address: `Picked on map (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
        });
      });

      setMapReady(true);
      setTimeout(() => map.invalidateSize({ animate: false }), 120);
    })();

    return () => {
      mounted = false;
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  // Auto-fit fleet bounds ONCE on initial mount so southern/northern India vehicles are never clipped off-screen
  useEffect(() => {
    const map = mapRef.current;
    const L = leafletRef.current;
    if (!mapReady || !map || !L || initialFittedRef.current) return;
    if (selectedId || restoreView || playbackVehicle) {
      initialFittedRef.current = true;
      return;
    }
    const valid = vehicles.filter((v) => isValidLatLng(v.telemetry?.lat, v.telemetry?.lng));
    if (valid.length === 0) return;
    initialFittedRef.current = true;
    if (valid.length === 1) {
      map.setView([valid[0].telemetry.lat, valid[0].telemetry.lng], 12, { animate: false });
    } else {
      const bounds = L.latLngBounds(valid.map((v) => [v.telemetry.lat, v.telemetry.lng] as [number, number]));
      map.fitBounds(bounds, { padding: [58, 58], maxZoom: 12, animate: false });
    }
  }, [mapReady, vehicles, selectedId, restoreView, playbackVehicle]);

  // Keep Leaflet viewport synced whenever container resizes (e.g., Live Drawer open/close)
  useEffect(() => {
    const el = containerRef.current;
    const map = mapRef.current;
    if (!mapReady || !el || !map) return;
    const sync = () => map.invalidateSize({ animate: false });
    sync();
    const t = setTimeout(sync, 180);
    if (typeof ResizeObserver === 'undefined') return () => clearTimeout(t);
    const ro = new ResizeObserver(() => sync());
    ro.observe(el);
    return () => {
      clearTimeout(t);
      ro.disconnect();
    };
  }, [mapReady, selectedId, playbackVehicle]);

  // Single authoritative tile layer effect with accurate per-layer attribution (zero double-fetch on mount!)
  useEffect(() => {
    const map = mapRef.current;
    const L = leafletRef.current;
    if (!mapReady || !map || !L) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const tileUrl = satellite
      ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
    const attribution = satellite
      ? 'Tiles &copy; Esri'
      : '&copy; OpenStreetMap contributors';
    tileLayerRef.current = L.tileLayer(tileUrl, {
      maxZoom: 19,
      noWrap: true,
      bounds: [
        [-85, -180],
        [85, 180],
      ],
      attribution,
    }).addTo(map);
  }, [mapReady, satellite]);

  // Draw Geofences & POIs
  useEffect(() => {
    const L = leafletRef.current;
    const group = geoGroupRef.current;
    if (!L || !group) return;
    group.clearLayers();
    if (!showGeofences) return;

    for (const gf of geofences) {
      const style = {
        color: gf.color,
        fillColor: gf.color,
        fillOpacity: 0.12,
        weight: 2,
        dashArray: gf.category === 'STAY_AWAY' ? '6 4' : undefined,
      };
      if (gf.shape === 'CIRCLE' && isValidLatLng(gf.center.lat, gf.center.lng)) {
        L.circle([gf.center.lat, gf.center.lng], { radius: gf.radiusM, ...style })
          .bindTooltip(`${escapeHtml(gf.name)} (${escapeHtml(gf.category)}) · Tol: ${gf.toleranceM}m`)
          .addTo(group);
      } else if (gf.shape === 'CORRIDOR' && gf.points.length >= 2) {
        L.polyline(
          gf.points.filter((p) => isValidLatLng(p.lat, p.lng)).map((p) => [p.lat, p.lng] as [number, number]),
          { color: gf.color, weight: 5, opacity: 0.5, smoothFactor: 0.2, lineCap: 'round', lineJoin: 'round' }
        )
          .bindTooltip(
            gf.speedLimitKmph
              ? `${escapeHtml(gf.name)} · Limit ${gf.speedLimitKmph} km/h`
              : `${escapeHtml(gf.name)} (${escapeHtml(gf.category)})`
          )
          .addTo(group);
      } else if (gf.points.length >= 3) {
        L.polygon(
          gf.points.filter((p) => isValidLatLng(p.lat, p.lng)).map((p) => [p.lat, p.lng] as [number, number]),
          style
        )
          .bindTooltip(`${escapeHtml(gf.name)} (${escapeHtml(gf.category)})`)
          .addTo(group);
      }
    }

    for (const p of pois) {
      if (!isValidLatLng(p.lat, p.lng)) continue;
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:22px;height:22px;border-radius:999px;background:#f2790d;border:2px solid #fff;color:#fff;font-size:9px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,.3)">P</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      L.marker([p.lat, p.lng], { icon })
        .bindTooltip(`POI: ${escapeHtml(p.name)} (${escapeHtml(p.category)})`)
        .addTo(group);
    }
  }, [mapReady, geofences, pois, showGeofences]);

  const handleMarkerClick = (vehicleId: string) => {
    const fresh = latestVehiclesRef.current.find((x) => x.id === vehicleId);
    if (!fresh) return;
    if (quickPinRef.current) {
      setQuickPinMode(false);
      onPickRef.current?.(
        {
          lat: Number(fresh.telemetry.lat.toFixed(6)),
          lng: Number(fresh.telemetry.lng.toFixed(6)),
          address: fresh.telemetry.geofenceRelative || fresh.telemetry.address || `${fresh.regNumber} live location`,
          suggestedName: `${fresh.regNumber} Zone`,
        },
        getCurrentMapView()
      );
    } else if (pickerModeRef.current) {
      jumpToVehicleForFence(fresh);
    } else {
      onSelectRef.current?.(fresh);
    }
  };

  // Draw Vehicle Markers with TRUE in-place DOM updates + collision-aware labels + clean cluster teardown
  useEffect(() => {
    const L = leafletRef.current;
    const group = layerGroupRef.current;
    const map = mapRef.current;
    if (!mapReady || !L || !group || !map) return;

    const list = playbackVehicle
      ? []
      : vehicles.filter((v) => {
          if (!isValidLatLng(v.telemetry?.lat, v.telemetry?.lng)) return false;
          if (selectedId && v.id === selectedId) return true;
          if (statusFilter === 'ALL') return true;
          if (statusFilter === 'ALERT') return isAlertStatus(v.status);
          return v.status === statusFilter;
        });

    const shouldCluster = clusterMode && mapZoom < 12 && list.length > 1;

    if (shouldCluster) {
      wasClusteredRef.current = true;
      group.clearLayers();
      markerMapRef.current.clear();
      markerMetaRef.current.clear();
      glideMapRef.current.clear();
      lastTargetRef.current.clear();

      const cellPx = 68;
      const buckets = new Map<string, Vehicle[]>();
      for (const v of list) {
        const pt = map.latLngToContainerPoint([v.telemetry.lat, v.telemetry.lng]);
        const key = `${Math.floor(pt.x / cellPx)}:${Math.floor(pt.y / cellPx)}`;
        const arr = buckets.get(key) || [];
        arr.push(v);
        buckets.set(key, arr);
      }
      for (const bucket of buckets.values()) {
        if (bucket.length === 1) {
          const v = bucket[0];
          const col = statusColor(v.status);
          const deg = v.telemetry.heading || 0;
          const icon = L.divIcon({
            className: '',
            html: `<div style="width:28px;height:28px;border-radius:999px;background:${col};border:2px solid #fff;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(0,0,0,.32)"><svg width="13" height="13" viewBox="0 0 24 24" fill="#fff" style="transform:rotate(${deg}deg)"><path d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/></svg></div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 14],
          });
          L.marker([v.telemetry.lat, v.telemetry.lng], { icon })
            .bindTooltip(`<b>${escapeHtml(v.regNumber)}</b> · ${escapeHtml(formatStatusLabel(v.status))}`)
            .on('click', () => handleMarkerClick(v.id))
            .addTo(group);
        } else {
          const avgLat = bucket.reduce((s, x) => s + x.telemetry.lat, 0) / bucket.length;
          const avgLng = bucket.reduce((s, x) => s + x.telemetry.lng, 0) / bucket.length;
          const moving = bucket.filter((x) => x.status === 'MOVING').length;
          const idle = bucket.filter((x) => x.status === 'IDLE').length;
          const parked = bucket.filter((x) => x.status === 'PARKED').length;
          const alerts = bucket.filter((x) => isAlertStatus(x.status)).length;
          const bg = moving > 0 ? '#0e7a3d' : alerts > 0 ? '#dc2626' : '#1976d2';
          const ring = alerts > 0 && moving > 0 ? 'box-shadow:0 0 0 3px rgba(220,38,38,0.55), 0 4px 14px rgba(0,0,0,.32)' : 'box-shadow:0 4px 14px rgba(0,0,0,.32)';
          const icon = L.divIcon({
            className: '',
            html: `<div style="width:40px;height:40px;border-radius:999px;background:${bg};border:3px solid #fff;color:#fff;font-size:13px;font-weight:800;display:flex;align-items:center;justify-content:center;${ring}">${bucket.length}</div>`,
            iconSize: [40, 40],
            iconAnchor: [20, 20],
          });
          const summaryParts = [
            moving > 0 ? `${moving} moving` : '',
            idle > 0 ? `${idle} idle` : '',
            parked > 0 ? `${parked} parked` : '',
            alerts > 0 ? `${alerts} alert` : '',
          ].filter(Boolean);
          L.marker([avgLat, avgLng], { icon })
            .bindTooltip(`<b>${bucket.length} vehicles</b><br/>${summaryParts.join(' · ')}`)
            .on('click', () => map.flyTo([avgLat, avgLng], Math.min(13, map.getZoom() + 3), { duration: 0.6 }))
            .addTo(group);
        }
      }
      return;
    }

    // Cleanly clear anonymous cluster markers whenever leaving cluster mode (fixes ghost cluster bubbles!)
    if (wasClusteredRef.current) {
      group.clearLayers();
      markerMapRef.current.clear();
      markerMetaRef.current.clear();
      glideMapRef.current.clear();
      lastTargetRef.current.clear();
      wasClusteredRef.current = false;
    }

    // Remove stale individual markers
    const activeIds = new Set(list.map((v) => v.id));
    for (const [id, marker] of markerMapRef.current.entries()) {
      if (!activeIds.has(id)) {
        group.removeLayer(marker);
        markerMapRef.current.delete(id);
        markerMetaRef.current.delete(id);
        glideMapRef.current.delete(id);
        lastTargetRef.current.delete(id);
      }
    }

    // Screen-space collision-aware label layout: keeps all vehicles visible while eliminating stacked/overlapping plates!
    const visibleLabelIds = new Set<string>();
    if (showLabels && list.length > 0) {
      const priorityScore = (v: Vehicle) => {
        if (v.id === selectedId) return 0;
        if (v.immobilized || isAlertStatus(v.status)) return 1;
        if (v.status === 'MOVING') return 2;
        if (v.status === 'IDLE') return 3;
        return 4;
      };
      const prioritized = [...list].sort((a, b) => priorityScore(a) - priorityScore(b));
      const placedBoxes: { x: number; y: number }[] = [];
      for (const v of prioritized) {
        const pt = map.latLngToContainerPoint([v.telemetry.lat, v.telemetry.lng]);
        const isSel = v.id === selectedId;
        const collides = placedBoxes.some(
          (b) => Math.abs(pt.x - b.x) < 104 && Math.abs(pt.y - b.y) < 62
        );
        if (isSel || (!collides && mapZoom >= 4)) {
          visibleLabelIds.add(v.id);
          placedBoxes.push({ x: pt.x, y: pt.y });
        }
      }
    } else if (selectedId) {
      visibleLabelIds.add(selectedId);
    }

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const nowMs = performance.now();

    let addedAnyGlide = false;
    for (const v of list) {
      const isSelected = selectedId === v.id;
      const showThisLabel = visibleLabelIds.has(v.id);
      const unwrappedHeading = unwrapHeading(headingMapRef.current.get(v.id), v.telemetry.heading || 0);
      headingMapRef.current.set(v.id, unwrappedHeading);

      const pill = getSpeedPillDisplay(v);
      const tooltipText = `<b>${escapeHtml(v.regNumber)}</b> (${escapeHtml(v.alias)})<br/>${escapeHtml(pill.text)} · ${escapeHtml(formatStatusLabel(v.status))}`;
      const existing = markerMapRef.current.get(v.id);
      const prevMeta = markerMetaRef.current.get(v.id);
      const zOffset = isSelected
        ? 1000
        : showThisLabel
          ? v.status === 'MOVING'
            ? 300
            : 200
          : v.status === 'MOVING'
            ? 100
            : 0;

      if (existing) {
        const lastTarget = lastTargetRef.current.get(v.id);
        const targetChanged =
          !lastTarget ||
          Math.abs(v.telemetry.lat - lastTarget.lat) > 0.00001 ||
          Math.abs(v.telemetry.lng - lastTarget.lng) > 0.00001;

        if (targetChanged) {
          const curPos = existing.getLatLng();
          const dLat = Math.abs(v.telemetry.lat - curPos.lat);
          const dLng = Math.abs(v.telemetry.lng - curPos.lng);
          const hugeJump = dLat > 0.05 || dLng > 0.05;
          const prevPacketMs = lastPacketMsRef.current.get(v.id);
          const adaptiveDuration = prevPacketMs
            ? Math.max(900, Math.min(4000, (nowMs - prevPacketMs) * 1.02))
            : 1950;
          lastPacketMsRef.current.set(v.id, nowMs);
          lastTargetRef.current.set(v.id, { lat: v.telemetry.lat, lng: v.telemetry.lng });

          if (!hugeJump && !reduceMotion && document.visibilityState === 'visible') {
            glideMapRef.current.set(v.id, {
              fromLat: curPos.lat,
              fromLng: curPos.lng,
              toLat: v.telemetry.lat,
              toLng: v.telemetry.lng,
              startMs: nowMs,
              durationMs: adaptiveDuration,
            });
            addedAnyGlide = true;
          } else {
            glideMapRef.current.delete(v.id);
            existing.setLatLng([v.telemetry.lat, v.telemetry.lng]);
          }
        }

        const sizeChanged =
          !prevMeta || prevMeta.category !== v.category || prevMeta.isSelected !== isSelected;
        const patched = !sizeChanged && patchMarkerDom(existing.getElement(), v, isSelected, showThisLabel, unwrappedHeading);
        if (!patched) {
          existing.setIcon(
            L.divIcon({
              className: '',
              html: buildVehicleMarkerHtml(v, isSelected, showThisLabel, unwrappedHeading),
              iconSize: [0, 0],
            })
          );
        }
        markerMetaRef.current.set(v.id, { category: v.category, isSelected, showLabels: showThisLabel });
        existing.setZIndexOffset(zOffset);
        existing.setTooltipContent(tooltipText);
      } else {
        const marker = L.marker([v.telemetry.lat, v.telemetry.lng], {
          zIndexOffset: zOffset,
          icon: L.divIcon({
            className: '',
            html: buildVehicleMarkerHtml(v, isSelected, showThisLabel, unwrappedHeading),
            iconSize: [0, 0],
          }),
        })
          .bindTooltip(tooltipText, { direction: 'top', offset: [0, -24] })
          .on('click', () => handleMarkerClick(v.id))
          .addTo(group);
        markerMapRef.current.set(v.id, marker);
        markerMetaRef.current.set(v.id, { category: v.category, isSelected, showLabels: showThisLabel });
        lastTargetRef.current.set(v.id, { lat: v.telemetry.lat, lng: v.telemetry.lng });
        lastPacketMsRef.current.set(v.id, nowMs);
      }
    }

    if (addedAnyGlide) {
      startGlideLoop();
    }
  }, [mapReady, vehicles, selectedId, playbackVehicle, mapZoom, mapMoveRev, clusterMode, showLabels, statusFilter, startGlideLoop]); // eslint-disable-line react-hooks/exhaustive-deps

  // Restore previous map camera view (from GeoFence Map button or return-to-map after creation)
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || !restoreView) return;
    map.setView([restoreView.lat, restoreView.lng], restoreView.zoom, { animate: false });
    onRestoredView?.();
  }, [mapReady, restoreView, onRestoredView]);

  // Crosshair cursor when placing a GeoFence pin directly on the map
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.style.cursor = quickPinMode || geofencePickerMode ? 'crosshair' : '';
    return () => {
      container.style.cursor = '';
    };
  }, [quickPinMode, geofencePickerMode]);

  // Center map smoothly when selectedId changes OR user taps Current Location button
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedId) return;
    const v = vehicles.find((item) => item.id === selectedId);
    if (v && isValidLatLng(v.telemetry.lat, v.telemetry.lng)) {
      map.invalidateSize({ animate: false });
      map.flyTo([v.telemetry.lat, v.telemetry.lng], Math.max(map.getZoom(), locateTrigger > 0 ? 13 : 9), { duration: 0.6 });
    }
  }, [selectedId, locateTrigger]); // eslint-disable-line react-hooks/exhaustive-deps

  // Draw Playback route & distinct stops ONCE per playback vehicle (no redraw flicker on scrub!)
  useEffect(() => {
    const L = leafletRef.current;
    const group = playbackGroupRef.current;
    const map = mapRef.current;
    if (!L || !group || !map) return;
    group.clearLayers();
    playbackScrubMarkerRef.current = null;
    if (!playbackVehicle || playbackPoints.length === 0) {
      playbackFittedIdRef.current = null;
      return;
    }

    const coords = playbackPoints.map((p) => [p.lat, p.lng] as [number, number]);
    if (coords.length > 1) {
      L.polyline(coords, { color: '#0e7a3d', weight: 4, opacity: 0.85, smoothFactor: 0.2, lineCap: 'round', lineJoin: 'round' }).addTo(group);
    }

    let stopNum = 0;
    playbackPoints.forEach((p, idx) => {
      const isStart = idx === 0;
      const isEnd = idx === playbackPoints.length - 1;
      const isStopTransition = idx > 0 && playbackPoints[idx - 1].speedKmph > 2 && p.speedKmph <= 2;
      if (isStart || isEnd || isStopTransition) {
        stopNum += 1;
        const stopIcon = L.divIcon({
          className: '',
          html: `<div style="width:22px;height:22px;border-radius:999px;background:${isStart ? '#0e7a3d' : isEnd ? '#dc2626' : '#f2790d'};border:2px solid #fff;color:#fff;font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,.3)">${stopNum}</div>`,
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        });
        L.marker([p.lat, p.lng], { icon: stopIcon })
          .bindTooltip(`${isStart ? 'Start' : isEnd ? 'End' : 'Stop'} · ${Math.round(p.speedKmph)} km/h · ${formatIstTime(p.recordedAt)} IST`)
          .addTo(group);
      }
    });

    const first = playbackPoints[0];
    const curIcon = L.divIcon({
      className: '',
      html: `<div style="width:18px;height:18px;border-radius:999px;background:#1976d2;border:3px solid #fff;box-shadow:0 0 0 6px rgba(25,118,210,.28)"></div>`,
      iconSize: [18, 18],
      iconAnchor: [9, 9],
    });
    playbackScrubMarkerRef.current = L.marker([first.lat, first.lng], { icon: curIcon, zIndexOffset: 900 })
      .bindTooltip(`${Math.round(first.speedKmph)} km/h · ${formatIstTime(first.recordedAt)} IST`)
      .addTo(group);

    if (playbackFittedIdRef.current !== `${playbackVehicle.id}:${playbackPoints.length}` && coords.length > 1) {
      playbackFittedIdRef.current = `${playbackVehicle.id}:${playbackPoints.length}`;
      map.fitBounds(L.latLngBounds(coords), { padding: [60, 60] });
    }
  }, [mapReady, playbackVehicle?.id, playbackPoints]);

  // Move ONLY the blue playback scrubber marker on tick + gently pan if marker leaves viewport
  useEffect(() => {
    const marker = playbackScrubMarkerRef.current;
    const map = mapRef.current;
    if (!marker || playbackPoints.length === 0) return;
    const cur = playbackPoints[Math.min(playIndex, playbackPoints.length - 1)];
    if (!cur) return;
    marker.setLatLng([cur.lat, cur.lng]);
    marker.setTooltipContent(`${Math.round(cur.speedKmph)} km/h · ${formatIstTime(cur.recordedAt)} IST`);
    if (map && playing && !map.getBounds().pad(-0.12).contains([cur.lat, cur.lng])) {
      map.panTo([cur.lat, cur.lng], { animate: true, duration: 0.4 });
    }
  }, [playIndex, playbackPoints, playing]);

  // Render preview pin + circle when in GeoFence Picker Mode
  useEffect(() => {
    const L = leafletRef.current;
    const group = pickerGroupRef.current;
    if (!L || !group) return;
    group.clearLayers();
    if (!geofencePickerMode || !pickedLoc) return;
    L.circle([pickedLoc.lat, pickedLoc.lng], {
      radius: 2500,
      color: '#f2790d',
      fillColor: '#0e7a3d',
      fillOpacity: 0.14,
      weight: 2,
      dashArray: '6 4',
    }).addTo(group);
    const pin = L.divIcon({
      className: '',
      html: `<div style="width:26px;height:26px;border-radius:999px;background:#f2790d;border:3px solid #fff;box-shadow:0 0 0 8px rgba(242,121,13,.28)"></div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });
    L.marker([pickedLoc.lat, pickedLoc.lng], { icon: pin }).addTo(group);
  }, [mapReady, geofencePickerMode, pickedLoc]);

  useEffect(() => {
    if (!geofencePickerMode) {
      setPickerQuery('');
      setPickedLoc(null);
    }
  }, [geofencePickerMode]);

  const pickerMatches = useMemo(() => {
    if (!geofencePickerMode) return [];
    const q = pickerQuery.trim().toLowerCase();
    return vehicles
      .filter((v) => !q || v.regNumber.toLowerCase().includes(q) || v.alias.toLowerCase().includes(q))
      .slice(0, 6);
  }, [geofencePickerMode, pickerQuery, vehicles]);

  const jumpToVehicleForFence = (v: Vehicle) => {
    setPickerQuery(v.regNumber);
    const next = {
      lat: Number(v.telemetry.lat.toFixed(6)),
      lng: Number(v.telemetry.lng.toFixed(6)),
      address: v.telemetry.geofenceRelative || v.telemetry.address || `${v.regNumber} live location`,
      suggestedName: `${v.regNumber} Zone`,
    };
    setPickedLoc(next);
    mapRef.current?.flyTo([next.lat, next.lng], 13, { duration: 0.7 });
  };

  const handleFitAll = () => {
    const map = mapRef.current;
    const L = leafletRef.current;
    const valid = vehicles.filter((v) => isValidLatLng(v.telemetry?.lat, v.telemetry?.lng));
    if (!map || !L || valid.length === 0) return;
    if (valid.length === 1) {
      map.flyTo([valid[0].telemetry.lat, valid[0].telemetry.lng], 12, { duration: 0.6 });
      return;
    }
    const bounds = L.latLngBounds(valid.map((v) => [v.telemetry.lat, v.telemetry.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [58, 58], maxZoom: 12 });
  };

  const handleRefreshClick = async () => {
    if (!onRefreshPing || refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshPing(selectedId || undefined);
    } finally {
      setTimeout(() => setRefreshing(false), 450);
    }
  };

  const searchMatches = useMemo(() => {
    const q = mapSearch.trim().toLowerCase();
    if (!q) return vehicles.slice(0, 6);
    return vehicles
      .filter((v) => v.regNumber.toLowerCase().includes(q) || v.alias.toLowerCase().includes(q) || v.imei.includes(q))
      .slice(0, 6);
  }, [mapSearch, vehicles]);

  const handleSelectSearchVehicle = (v: Vehicle) => {
    setMapSearch(v.regNumber);
    setSearchFocused(false);
    if (isValidLatLng(v.telemetry.lat, v.telemetry.lng)) {
      mapRef.current?.flyTo([v.telemetry.lat, v.telemetry.lng], Math.max(mapRef.current.getZoom(), 12), { duration: 0.65 });
    }
    onSelectVehicle?.(v);
  };

  const activePlaybackPt = playbackPoints[Math.min(playIndex, Math.max(0, playbackPoints.length - 1))];

  const toggleStatusFilter = (next: MapStatusFilter) => {
    setStatusFilter((cur) => (cur === next ? 'ALL' : next));
  };

  return (
    <div className={`relative isolate z-0 w-full overflow-hidden rounded-none border border-vt-line lg:rounded-2xl ${dark && !satellite ? 'vt-osm-dark' : ''} ${heightClass}`}>
      <div ref={containerRef} className="h-full w-full" />

      {/* Left Floating Vertical Map Toolbar */}
      <div className="no-print absolute left-2.5 top-2.5 z-[400] flex flex-col gap-1.5 sm:left-3 sm:top-3 sm:gap-2">
        <button
          type="button"
          onClick={() => setSatellite((s) => !s)}
          title={satellite ? 'Switch to Street Map' : 'Switch to Satellite View'}
          aria-label="Toggle Satellite / Street Map"
          aria-pressed={satellite}
          className={`flex h-9 w-9 items-center justify-center rounded-xl border shadow-md transition ${
            satellite ? 'border-vt-green bg-vt-green text-white' : 'border-vt-line bg-vt-card text-vt-ink hover:border-vt-green'
          }`}
        >
          <Satellite className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setShowGeofences((g) => !g)}
          title={showGeofences ? 'Hide GeoFences & POIs' : 'Show GeoFences & POIs'}
          aria-label="Toggle Geofences and POIs"
          aria-pressed={showGeofences}
          className={`flex h-9 w-9 items-center justify-center rounded-xl border shadow-md transition ${
            showGeofences ? 'border-vt-green bg-vt-green text-white' : 'border-vt-line bg-vt-card text-vt-ink hover:border-vt-green'
          }`}
        >
          <Layers className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setShowLabels((l) => !l)}
          title={showLabels ? 'Hide Vehicle Numbers & Speed Badges' : 'Show Vehicle Numbers & Speed Badges'}
          aria-label="Toggle Vehicle Numbers and Speed Badges"
          aria-pressed={showLabels}
          className={`flex h-9 w-9 items-center justify-center rounded-xl border shadow-md transition ${
            showLabels ? 'border-vt-orange bg-vt-orange text-white' : 'border-vt-line bg-vt-card text-vt-ink hover:border-vt-orange'
          }`}
        >
          <Tag className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setClusterMode((c) => !c)}
          title={clusterMode ? 'Disable Cluster Overview' : 'Enable Cluster Overview'}
          aria-label="Toggle Cluster Overview"
          aria-pressed={clusterMode}
          className={`flex h-9 w-9 items-center justify-center rounded-xl border shadow-md transition ${
            clusterMode ? 'border-[#1976d2] bg-[#1976d2] text-white' : 'border-vt-line bg-vt-card text-vt-ink hover:border-[#1976d2]'
          }`}
        >
          <LayoutGrid className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => void handleRefreshClick()}
          disabled={refreshing}
          title={selectedId ? 'Ping Selected Vehicle & Sync' : 'Sync All Live Fleet Positions'}
          aria-label="Refresh Live Fleet Positions"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-vt-line bg-vt-card text-vt-ink shadow-md transition hover:border-vt-green hover:text-vt-green disabled:opacity-70"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin text-vt-green' : ''}`} />
        </button>
      </div>

      {/* Bottom-Right Recenter + Zoom Controls (spaced cleanly above Leaflet attribution bar) */}
      <div className="no-print absolute bottom-20 right-2.5 z-[400] flex flex-col gap-1.5 md:bottom-8 md:right-3">
        <button
          type="button"
          onClick={handleFitAll}
          title="Fit All Vehicles"
          aria-label="Fit All Vehicles"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-vt-line bg-vt-card text-vt-ink shadow-md transition hover:border-vt-green"
        >
          <Crosshair className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomIn()}
          title="Zoom In"
          aria-label="Zoom In"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-vt-line bg-vt-card text-vt-ink shadow-md transition hover:border-vt-green"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomOut()}
          title="Zoom Out"
          aria-label="Zoom Out"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-vt-line bg-vt-card text-vt-ink shadow-md transition hover:border-vt-green"
        >
          <Minus className="h-4 w-4" />
        </button>
      </div>

      {/* Direct Vehicle Search Bar + One-Click "+ Add GeoFence" Button + Interactive Status Filter Legend */}
      {!playbackVehicle && !geofencePickerMode && (
        <div className="no-print pointer-events-none absolute left-[52px] right-2.5 top-2.5 z-[420] flex flex-col gap-1.5 sm:left-14 sm:right-3 sm:top-3 md:flex-row md:flex-wrap md:items-start md:gap-2">
          <div className="flex items-center gap-1.5 md:contents">
            <div className="pointer-events-auto relative min-w-0 flex-1 md:w-full md:max-w-[250px] md:flex-none">
            <div className="flex items-center gap-1.5 rounded-full border border-vt-line bg-vt-card/95 px-2.5 py-1.5 shadow-md backdrop-blur sm:px-3">
              <Search className="h-3.5 w-3.5 shrink-0 text-vt-muted" />
              <input
                aria-label="Search vehicle on map"
                value={mapSearch}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
                onChange={(e) => setMapSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchMatches[0]) {
                    e.preventDefault();
                    handleSelectSearchVehicle(searchMatches[0]);
                  }
                }}
                placeholder="Search vehicle number..."
                className="w-full min-w-0 bg-transparent text-xs font-semibold text-vt-ink placeholder:text-vt-muted focus:outline-none"
              />
              {mapSearch && (
                <button type="button" onClick={() => setMapSearch('')} aria-label="Clear vehicle search">
                  <X className="h-3.5 w-3.5 text-vt-muted hover:text-vt-ink" />
                </button>
              )}
            </div>
            {searchFocused && (
              <div className="mt-1 max-h-56 divide-y divide-vt-line overflow-y-auto rounded-2xl border border-vt-line bg-vt-card shadow-xl">
                {searchMatches.length === 0 ? (
                  <div className="px-3 py-2.5 text-center text-xs font-medium text-vt-muted">
                    No matching vehicle found
                  </div>
                ) : (
                  searchMatches.map((v) => {
                    const pill = getSpeedPillDisplay(v);
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleSelectSearchVehicle(v);
                        }}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-vt-greenSoft"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-bold text-vt-ink">{v.regNumber}</div>
                          <div className="truncate text-[10px] text-vt-muted">{v.alias}</div>
                        </div>
                        <span
                          className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
                          style={{ backgroundColor: pill.bg }}
                        >
                          {pill.text}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {!quickPinMode ? (
            <button
              type="button"
              onClick={() => {
                setQuickPinMode(true);
                setSearchFocused(false);
                onStartQuickGeofence?.();
              }}
              className="pointer-events-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-vt-orange px-2.5 py-1.5 text-[11px] font-extrabold text-white shadow-md transition hover:bg-vt-orange2 sm:px-3.5 sm:py-2 sm:text-xs"
              title="Click a location or vehicle on the map to create a GeoFence"
            >
              <MapPin className="h-3.5 w-3.5" />
              <span className="sm:hidden">+ Fence</span>
              <span className="hidden sm:inline">+ Add GeoFence</span>
            </button>
          ) : (
            <div className="pointer-events-auto flex items-center gap-2 rounded-full border-2 border-vt-orange bg-vt-card/95 px-3 py-1.5 text-[11px] font-bold text-vt-ink shadow-xl backdrop-blur sm:px-3.5 sm:text-xs">
              <MapPin className="h-3.5 w-3.5 shrink-0 animate-bounce text-vt-orange sm:h-4 sm:w-4" />
              <span className="truncate">Tap map to place GeoFence</span>
              <button
                type="button"
                onClick={() => setQuickPinMode(false)}
                className="ml-1 shrink-0 rounded-full bg-red-600/10 px-2 py-0.5 text-[10px] font-bold text-red-600 hover:bg-red-600/20"
              >
                Cancel
              </button>
            </div>
          )}
          </div>

          {!quickPinMode && (
            <div className="pointer-events-auto ml-auto hidden items-center gap-1 rounded-full border border-vt-line bg-vt-card/95 p-1 text-[11px] font-bold shadow-md backdrop-blur md:flex">
              <button
                type="button"
                onClick={() => toggleStatusFilter('MOVING')}
                title="Filter Moving vehicles"
                className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 transition ${
                  statusFilter === 'MOVING'
                    ? 'bg-[#0e7a3d] text-white'
                    : 'text-vt-ink hover:bg-vt-surface2'
                }`}
              >
                <i className={`h-2 w-2 rounded-full ${statusFilter === 'MOVING' ? 'bg-white' : 'bg-[#0e7a3d]'}`} />
                <span>Moving</span>
                <span className="opacity-75">{statusCounts.moving}</span>
              </button>
              <button
                type="button"
                onClick={() => toggleStatusFilter('IDLE')}
                title="Filter Idle vehicles"
                className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 transition ${
                  statusFilter === 'IDLE'
                    ? 'bg-[#f2790d] text-white'
                    : 'text-vt-ink hover:bg-vt-surface2'
                }`}
              >
                <i className={`h-2 w-2 rounded-full ${statusFilter === 'IDLE' ? 'bg-white' : 'bg-[#f2790d]'}`} />
                <span>Idle</span>
                <span className="opacity-75">{statusCounts.idle}</span>
              </button>
              <button
                type="button"
                onClick={() => toggleStatusFilter('PARKED')}
                title="Filter Parked vehicles"
                className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 transition ${
                  statusFilter === 'PARKED'
                    ? 'bg-[#1976d2] text-white'
                    : 'text-vt-ink hover:bg-vt-surface2'
                }`}
              >
                <i className={`h-2 w-2 rounded-full ${statusFilter === 'PARKED' ? 'bg-white' : 'bg-[#1976d2]'}`} />
                <span>Parked</span>
                <span className="opacity-75">{statusCounts.parked}</span>
              </button>
              <button
                type="button"
                onClick={() => toggleStatusFilter('ALERT')}
                title="Filter Alert / Offline vehicles"
                className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 transition ${
                  statusFilter === 'ALERT'
                    ? 'bg-[#dc2626] text-white'
                    : 'text-vt-ink hover:bg-vt-surface2'
                }`}
              >
                <i className={`h-2 w-2 rounded-full ${statusFilter === 'ALERT' ? 'bg-white' : 'bg-[#dc2626]'}`} />
                <span>Alert / Offline</span>
                <span className="opacity-75">{statusCounts.alert}</span>
              </button>
              {statusFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setStatusFilter('ALL')}
                  title="Show all vehicles"
                  className="rounded-full px-2 py-1 text-[10px] font-extrabold text-vt-muted hover:text-vt-ink"
                >
                  Reset
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* GeoFence Picker Overlay */}
      {geofencePickerMode && (
        <div className="no-print absolute left-[52px] right-2.5 top-2.5 z-[450] sm:left-14 sm:right-3 sm:top-3 mx-auto max-w-lg rounded-2xl border-2 border-vt-orange bg-vt-card/95 p-3 shadow-2xl backdrop-blur">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-extrabold text-vt-ink">Pick GeoFence Center on Map</div>
            <button
              type="button"
              onClick={onCancelGeofencePicker}
              className="rounded-full p-1 text-vt-muted hover:bg-vt-surface2"
              title="Cancel Picker"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="relative mt-2">
            <input
              value={pickerQuery}
              onChange={(e) => setPickerQuery(e.target.value)}
              placeholder="Enter vehicle number to jump to its live location..."
              className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
            />
            {pickerMatches.length > 0 && pickerQuery.trim() !== pickerMatches[0]?.regNumber && (
              <div className="absolute left-0 right-0 top-full mt-1 max-h-40 divide-y divide-vt-line overflow-y-auto rounded-xl border border-vt-line bg-vt-card shadow-lg">
                {pickerMatches.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => jumpToVehicleForFence(v)}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-vt-greenSoft"
                  >
                    <span className="font-bold text-vt-ink">
                      {v.regNumber} · <span className="font-normal text-vt-muted">{v.alias}</span>
                    </span>
                    <span className="font-mono text-[10px] text-vt-green">
                      {v.telemetry.lat.toFixed(4)}, {v.telemetry.lng.toFixed(4)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            {pickedLoc ? (
              <>
                <span className="font-mono font-bold text-vt-green">
                  Lat: {pickedLoc.lat.toFixed(5)} · Lng: {pickedLoc.lng.toFixed(5)}
                </span>
                <button
                  type="button"
                  onClick={() => onPickGeofenceLocation?.(pickedLoc, getCurrentMapView())}
                  className="rounded-full bg-vt-green px-3.5 py-1.5 text-[11px] font-bold text-white shadow hover:bg-vt-green2"
                >
                  Create GeoFence Here
                </button>
              </>
            ) : (
              <span className="text-vt-muted">Search a vehicle above, tap a vehicle pin, or click anywhere on the map.</span>
            )}
          </div>
        </div>
      )}

      {/* Playback Empty-Trail Fallback Banner (prevents ever being trapped on an empty map!) */}
      {playbackVehicle && !activePlaybackPt && (
        <div className="no-print absolute bottom-8 left-3 right-3 z-[450] mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl border border-vt-line bg-vt-card/95 p-3.5 shadow-2xl backdrop-blur">
          <div className="min-w-0">
            <div className="font-display text-xs font-bold text-vt-ink">
              Playback · {playbackVehicle.regNumber}
            </div>
            <p className="text-[11px] text-vt-muted">
              No recorded GPS trail available for this period yet.
            </p>
          </div>
          <button
            type="button"
            onClick={onClosePlayback}
            className="shrink-0 rounded-full bg-vt-green px-3.5 py-1.5 text-xs font-bold text-white hover:bg-vt-green2"
          >
            Exit Playback
          </button>
        </div>
      )}

      {/* Playback Bottom Bar */}
      {playbackVehicle && activePlaybackPt && (
        <div className="no-print absolute bottom-8 left-3 right-3 z-[450] mx-auto max-w-2xl rounded-2xl border border-vt-line bg-vt-card/95 p-3 shadow-2xl backdrop-blur">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!playing && playIndex >= playbackPoints.length - 1) setPlayIndex(0);
                  setPlaying((p) => !p);
                }}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-vt-green text-white shadow hover:bg-vt-green2"
                aria-label="Play or Pause"
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
              </button>
              <div>
                <div className="font-display text-xs font-bold text-vt-ink">
                  Playback · {playbackVehicle.regNumber}
                </div>
                <div className="text-[11px] text-vt-muted">
                  {Math.round(activePlaybackPt.speedKmph)} km/h · {playbackDistanceKm.toFixed(1)} km trail ·{' '}
                  {formatIstTime(activePlaybackPt.recordedAt)} IST · Point {playIndex + 1}/{playbackPoints.length}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {[1, 2, 3, 5].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setPlaySpeed(sp)}
                  className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                    playSpeed === sp ? 'bg-vt-orange text-white' : 'bg-vt-surface2 text-vt-muted'
                  }`}
                >
                  {sp}x
                </button>
              ))}
              <button
                type="button"
                onClick={onClosePlayback}
                className="ml-1 flex h-7 w-7 items-center justify-center rounded-full bg-red-600/15 text-red-600 hover:bg-red-600/25"
                title="Exit Playback"
                aria-label="Exit Playback"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <input
            aria-label="Playback timeline scrubber"
            type="range"
            min={0}
            max={Math.max(0, playbackPoints.length - 1)}
            value={Math.min(playIndex, Math.max(0, playbackPoints.length - 1))}
            onChange={(e) => setPlayIndex(Number(e.target.value))}
            className="mt-2.5 w-full accent-[#0e7a3d]"
          />
        </div>
      )}
    </div>
  );
}
