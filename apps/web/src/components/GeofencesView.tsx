'use client';

import { useEffect, useRef, useState } from 'react';
import type LType from 'leaflet';
import {
  Crosshair,
  MapPin,
  Pencil,
  Plus,
  Search,
  Trash2,
  Undo2,
  Upload,
  Waypoints,
  X,
} from 'lucide-react';
import type { Geofence, LatLng, Poi } from '@/lib/types';
import { apiFetch } from '@/lib/api';

function GeofenceDrawMap({
  shape,
  center,
  points,
  onAddPoint,
  onUndo,
  onClear,
}: {
  shape: string;
  center: LatLng;
  points: LatLng[];
  onAddPoint: (pt: LatLng) => void;
  onUndo: () => void;
  onClear: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const layerRef = useRef<LType.LayerGroup | null>(null);
  const onAddRef = useRef(onAddPoint);
  onAddRef.current = onAddPoint;

  useEffect(() => {
    let mounted = true;
    let observer: ResizeObserver | null = null;
    (async () => {
      if (!ref.current || mapRef.current) return;
      const L = (await import('leaflet')).default;
      if (!mounted || !ref.current) return;
      const map = L.map(ref.current, {
        center: [center.lat, center.lng],
        zoom: 12,
        minZoom: 4,
        maxZoom: 19,
        maxBounds: [[-60, -180], [85, 180]],
        maxBoundsViscosity: 1.0,
      });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        noWrap: true,
        bounds: [[-85, -180], [85, 180]],
        attribution: '© OSM',
      }).addTo(map);
      layerRef.current = L.layerGroup().addTo(map);
      map.on('click', (ev) => {
        onAddRef.current({ lat: Number(ev.latlng.lat.toFixed(6)), lng: Number(ev.latlng.lng.toFixed(6)) });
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
    if (!map || !Number.isFinite(center.lat) || !Number.isFinite(center.lng)) return;
    if (points.length === 0) {
      map.setView([center.lat, center.lng], map.getZoom(), { animate: true });
    }
  }, [center.lat, center.lng, points.length]);

  useEffect(() => {
    (async () => {
      const group = layerRef.current;
      if (!group) return;
      const L = (await import('leaflet')).default;
      group.clearLayers();
      points.forEach((p, idx) => {
        L.circleMarker([p.lat, p.lng], { radius: 5, color: '#0e7a3d', fillColor: '#f2790d', fillOpacity: 1 })
          .bindTooltip(`#${idx + 1}`)
          .addTo(group);
      });
      if (shape === 'CORRIDOR' && points.length >= 2) {
        L.polyline(points.map((p) => [p.lat, p.lng] as [number, number]), { color: '#7c3aed', weight: 4 }).addTo(group);
      } else if (points.length >= 3) {
        L.polygon(points.map((p) => [p.lat, p.lng] as [number, number]), { color: '#0e7a3d', fillOpacity: 0.2 }).addTo(group);
      }
    })();
  }, [points, shape]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-bold text-vt-muted">
        <span>Click map to add {shape.toLowerCase()} vertices ({points.length} added)</span>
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
  prefill?: GeofencePrefill | null;
  onClearPrefill?: () => void;
  onOpenMapPicker?: () => void;
  onCancelCreate?: () => void;
  onCreateGeofence: (payload: Record<string, unknown>) => Promise<void>;
  onUpdateGeofence?: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onDeleteGeofence: (id: string) => Promise<void>;
  onImportKml: (name: string, kmlText: string, category: string) => Promise<void>;
  onCreatePoi: (payload: Record<string, unknown>) => Promise<void>;
  onUpdatePoi?: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onDeletePoi?: (id: string) => Promise<void>;
}

const CATEGORY_INFO: Record<string, { label: string; desc: string; color: string }> = {
  AREA: { label: 'Area', desc: 'Entry/exit logging zone', color: '#0e7a3d' },
  STAY_IN: { label: 'Stay-In', desc: 'Alert if vehicle exits', color: '#1976d2' },
  STAY_AWAY: { label: 'Stay-Away', desc: 'Restricted zone alert', color: '#dc2626' },
  RISKY: { label: 'Risky Area', desc: 'High-theft / accident alert', color: '#f2790d' },
  CORRIDOR: { label: 'Road Corridor', desc: 'Route deviation & speed limit', color: '#7c3aed' },
};

const POI_CATEGORIES = ['WAREHOUSE', 'DEPOT', 'CLIENT', 'FUEL', 'WORKSHOP', 'SCHOOL', 'TOLL'] as const;

export default function GeofencesView({
  geofences,
  pois,
  prefill,
  onClearPrefill,
  onOpenMapPicker,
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
    speedLimitKmph: 60,
    transitTimeDays: 1,
    isPublic: true,
    color: '#1976d2',
  };
  const [form, setForm] = useState(defaultGfForm);

  const [kmlName, setKmlName] = useState('Highway Zone KML');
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
            className="rounded-full border border-vt-line px-2 py-1 text-[10px] font-bold text-vt-muted"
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
        className="rounded-full p-2 text-vt-muted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
        title={`Delete ${label}`}
        aria-label={`Delete ${label}`}
      >
        <Trash2 className="h-4 w-4" />
      </button>
    );
  };

  const qLower = q.trim().toLowerCase();
  const filteredFences = geofences.filter((g) => {
    if (catFilter !== 'ALL' && g.category !== catFilter) return false;
    if (!qLower) return true;
    return (
      g.name.toLowerCase().includes(qLower) ||
      g.code.toLowerCase().includes(qLower) ||
      (g.address || '').toLowerCase().includes(qLower) ||
      (g.groupName || '').toLowerCase().includes(qLower)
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

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-3 pb-24 pt-4 sm:px-5 md:pb-10">
      {/* Sub-header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-vt-green px-4 py-3 text-white shadow-md">
        <div className="flex items-center gap-2">
          <Waypoints className="h-5 w-5" />
          <div>
            <h1 className="font-display text-base font-bold">GeoFences &amp; POI Studio</h1>
            <p className="text-[11px] opacity-85">5 categories · Polygon/Circle/Corridor · Tolerance buffer · KML Upload</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {onOpenMapPicker && (
            <button
              type="button"
              onClick={onOpenMapPicker}
              className="flex items-center gap-1 rounded-full bg-vt-orange px-3 py-1.5 text-xs font-bold text-white shadow hover:bg-vt-orange2"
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
            className="flex items-center gap-1 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold hover:bg-white/25"
          >
            <Upload className="h-3.5 w-3.5" /> KML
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
            className="flex items-center gap-1 rounded-full bg-[#212121] px-3.5 py-1.5 text-xs font-bold text-white shadow"
          >
            <Plus className="h-3.5 w-3.5" /> {tab === 'GEOFENCES' ? 'Add GeoFence' : 'Add POI'}
          </button>
        </div>
      </div>

      {/* Tabs, Search & Category Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              setTab('GEOFENCES');
              setConfirmDeleteId(null);
              setBannerErr('');
            }}
            className={`rounded-full px-4 py-1.5 text-xs font-bold ${
              tab === 'GEOFENCES' ? 'bg-vt-green text-white' : 'border border-vt-line bg-vt-card text-vt-muted'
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
            className={`rounded-full px-4 py-1.5 text-xs font-bold ${
              tab === 'POIS' ? 'bg-vt-orange text-white' : 'border border-vt-line bg-vt-card text-vt-muted'
            }`}
          >
            POIs ({pois.length})
          </button>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
          <input
            aria-label={tab === 'GEOFENCES' ? 'Search geofences' : 'Search POIs'}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tab === 'GEOFENCES' ? 'Search zone name, code, address...' : 'Search POI name or address...'}
            className="vt-pill-input w-full py-2 pl-8 pr-8 text-xs text-vt-ink"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-vt-muted"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Category Filter Pills */}
      <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1">
        {tab === 'GEOFENCES'
          ? ['ALL', ...Object.keys(CATEGORY_INFO)].map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCatFilter(c)}
                className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold ${
                  catFilter === c ? 'bg-vt-ink text-vt-card' : 'border border-vt-line bg-vt-card text-vt-muted'
                }`}
              >
                {c === 'ALL' ? 'All Zones' : CATEGORY_INFO[c].label}
              </button>
            ))
          : ['ALL', ...POI_CATEGORIES].map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setPoiCatFilter(c)}
                className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold ${
                  poiCatFilter === c ? 'bg-vt-ink text-vt-card' : 'border border-vt-line bg-vt-card text-vt-muted'
                }`}
              >
                {c === 'ALL' ? 'All POIs' : c}
              </button>
            ))}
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
              : 'No geofences match your current search or category filter.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredFences.map((gf) => (
              <div key={gf.id} className="vt-card flex items-start justify-between gap-3 p-4">
                <div className="flex min-w-0 items-start gap-3">
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-display text-xs font-extrabold text-white shadow"
                    style={{ backgroundColor: gf.color }}
                  >
                    {gf.badge}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-vt-ink">{gf.name}</span>
                      <span className="rounded-full border border-vt-line bg-vt-surface2 px-2 py-0.5 text-[10px] font-bold text-vt-muted">
                        {gf.category}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-vt-muted">{gf.address}</p>
                    <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-semibold">
                      <span className="text-[#1976d2] dark:text-blue-400">
                        {gf.shape === 'CIRCLE' ? `${(gf.radiusM / 1000).toFixed(2)} km radius` : `${gf.shape} (${gf.points.length} pts)`}
                      </span>
                      <span className="text-vt-muted">· Tol: {gf.toleranceM}m</span>
                      {gf.speedLimitKmph && <span className="text-vt-orange">· Max {gf.speedLimitKmph} km/h</span>}
                      <span className="text-vt-muted">· {gf.isPublic ? 'Public' : 'Private'}</span>
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {onUpdateGeofence && (
                    <button
                      type="button"
                      onClick={() => openEditGeofence(gf)}
                      className="rounded-full p-2 text-vt-muted hover:bg-vt-surface2 hover:text-vt-ink"
                      title={`Edit ${gf.name}`}
                      aria-label={`Edit ${gf.name}`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {renderDeleteControl(gf.id, gf.name, () => onDeleteGeofence(gf.id))}
                </div>
              </div>
            ))}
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
          {filteredPois.map((p) => (
            <div key={p.id} className="vt-card flex items-start justify-between gap-3 p-4">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-vt-orangeSoft text-vt-orange">
                  <MapPin className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-vt-ink">{p.name}</span>
                    <span className="rounded-full border border-vt-line bg-vt-surface2 px-2 py-0.5 text-[10px] font-bold text-vt-muted">
                      {p.category}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-vt-muted">{p.address}</p>
                  <p className="mt-1.5 text-[11px] font-bold text-vt-green">
                    Tol: {p.toleranceM}m · Visits Today: {p.visitsToday} ·{' '}
                    <span className="font-mono font-normal text-vt-muted">
                      {p.lat.toFixed(4)}, {p.lng.toFixed(4)}
                    </span>
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {onUpdatePoi && (
                  <button
                    type="button"
                    onClick={() => openEditPoi(p)}
                    className="rounded-full p-2 text-vt-muted hover:bg-vt-surface2 hover:text-vt-ink"
                    title={`Edit ${p.name}`}
                    aria-label={`Edit ${p.name}`}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
                {onDeletePoi && renderDeleteControl(p.id, p.name, () => onDeletePoi(p.id))}
              </div>
            </div>
          ))}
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
              if (form.shape === 'CIRCLE' && form.radiusM < 25) {
                setGfError('Circle radius must be at least 25 meters.');
                return;
              }
              if ((form.shape === 'POLYGON' || form.shape === 'RECTANGLE') && form.points.length < 3) {
                setGfError(`Click the map to add at least 3 points for a ${form.shape.toLowerCase()}.`);
                return;
              }
              if (form.shape === 'CORRIDOR' && form.points.length < 2) {
                setGfError('Click the map to add at least 2 route points for a corridor.');
                return;
              }
              setBusyKey('save-gf');
              try {
                const payload = {
                  ...form,
                  speedLimitKmph: form.speedLimitKmph >= 10 ? form.speedLimitKmph : undefined,
                  center: { lat: form.lat, lng: form.lng },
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
            className="vt-card max-h-[90vh] w-full max-w-lg space-y-3 overflow-y-auto p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-vt-ink">
                {editingGfId ? 'Edit GeoFence' : 'Create GeoFence'}
              </h3>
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
            <div className="space-y-2 rounded-xl border border-vt-line bg-vt-surface2 p-2.5">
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

            <div className="grid grid-cols-2 gap-2.5">
              <input
                required
                aria-label="Zone Name"
                placeholder="Zone Name *"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="vt-pill-input px-3.5 py-2 text-xs text-vt-ink"
              />
              <input
                aria-label="Zone Code"
                placeholder="Code (e.g., GF-010)"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                className="vt-pill-input px-3.5 py-2 text-xs text-vt-ink"
              />
              <select
                aria-label="Category"
                value={form.category}
                onChange={(e) =>
                  setForm({ ...form, category: e.target.value, color: CATEGORY_INFO[e.target.value]?.color || '#0e7a3d' })
                }
                className="vt-pill-input px-3 py-2 text-xs text-vt-ink"
              >
                {Object.entries(CATEGORY_INFO).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label} — {v.desc}
                  </option>
                ))}
              </select>
              <select
                aria-label="Shape"
                value={form.shape}
                onChange={(e) => setForm({ ...form, shape: e.target.value })}
                className="vt-pill-input px-3 py-2 text-xs text-vt-ink"
              >
                <option value="CIRCLE">Circle</option>
                <option value="POLYGON">Polygon</option>
                <option value="RECTANGLE">Rectangle</option>
                <option value="CORRIDOR">Corridor / Road Fence</option>
              </select>
              <input
                type="number"
                step="any"
                min={-90}
                max={90}
                aria-label="Latitude"
                value={form.lat}
                onChange={(e) => setForm({ ...form, lat: Number(e.target.value) })}
                placeholder="Latitude"
                className="vt-pill-input px-3.5 py-2 text-xs text-vt-ink"
              />
              <input
                type="number"
                step="any"
                min={-180}
                max={180}
                aria-label="Longitude"
                value={form.lng}
                onChange={(e) => setForm({ ...form, lng: Number(e.target.value) })}
                placeholder="Longitude"
                className="vt-pill-input px-3.5 py-2 text-xs text-vt-ink"
              />
              {form.shape === 'CIRCLE' ? (
                <input
                  type="number"
                  min={25}
                  max={200000}
                  aria-label="Radius in meters"
                  value={form.radiusM}
                  onChange={(e) => setForm({ ...form, radiusM: Number(e.target.value) })}
                  placeholder="Radius (m)"
                  className="vt-pill-input px-3.5 py-2 text-xs text-vt-ink"
                />
              ) : (
                <input
                  aria-label="Group Name"
                  value={form.groupName}
                  onChange={(e) => setForm({ ...form, groupName: e.target.value })}
                  placeholder="Group Name"
                  className="vt-pill-input px-3.5 py-2 text-xs text-vt-ink"
                />
              )}
              <input
                type="number"
                min={10}
                max={200}
                aria-label="Speed Limit km/h"
                value={form.speedLimitKmph}
                onChange={(e) => setForm({ ...form, speedLimitKmph: Number(e.target.value) })}
                placeholder="Speed Limit km/h"
                className="vt-pill-input px-3.5 py-2 text-xs text-vt-ink"
              />
            </div>

            {form.shape !== 'CIRCLE' && (
              <GeofenceDrawMap
                shape={form.shape}
                center={{ lat: form.lat, lng: form.lng }}
                points={form.points}
                onAddPoint={(pt) => setForm((prev) => ({ ...prev, points: [...prev.points, pt] }))}
                onUndo={() => setForm((prev) => ({ ...prev, points: prev.points.slice(0, -1) }))}
                onClear={() => setForm((prev) => ({ ...prev, points: [] }))}
              />
            )}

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
              <label className="flex items-center gap-1.5 text-vt-muted">
                Color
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
              className="w-full rounded-full bg-vt-green py-2.5 text-xs font-bold text-white disabled:opacity-50"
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
              if (!kmlText.trim()) {
                setKmlError('Upload a .kml file or paste KML XML content.');
                return;
              }
              setBusyKey('kml');
              try {
                await onImportKml(kmlName.trim(), kmlText, kmlCategory);
                setKmlText('');
                setShowKml(false);
              } catch (err) {
                setKmlError(err instanceof Error ? err.message : 'KML import failed');
              } finally {
                setBusyKey(null);
              }
            }}
            className="vt-card max-h-[90vh] w-full max-w-lg space-y-3 overflow-y-auto p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-vt-ink">Import KML Geofence</h3>
              <button type="button" onClick={() => setShowKml(false)} aria-label="Close KML modal">
                <X className="h-5 w-5 text-vt-muted" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                required
                aria-label="KML Zone Name"
                value={kmlName}
                onChange={(e) => setKmlName(e.target.value)}
                placeholder="Zone Name *"
                className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
              />
              <select
                aria-label="KML Category"
                value={kmlCategory}
                onChange={(e) => setKmlCategory(e.target.value)}
                className="vt-pill-input w-full px-3 py-2 text-xs text-vt-ink"
              >
                {Object.entries(CATEGORY_INFO).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
            <label className="block cursor-pointer rounded-xl border border-dashed border-vt-line bg-vt-surface2 p-3 text-center text-xs font-semibold text-vt-ink hover:border-vt-orange">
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
                  if (!kmlName || kmlName === 'Highway Zone KML') {
                    setKmlName(file.name.replace(/\.(kml|xml)$/i, '').slice(0, 60));
                  }
                  setKmlError('');
                }}
              />
            </label>
            <textarea
              rows={5}
              required
              aria-label="KML XML Content"
              placeholder="<kml><Polygon><outerBoundaryIs><LinearRing><coordinates>lng,lat,0 ...</coordinates></LinearRing></outerBoundaryIs></Polygon></kml>"
              value={kmlText}
              onChange={(e) => setKmlText(e.target.value)}
              className="w-full rounded-xl border border-vt-line bg-vt-surface2 p-2.5 font-mono text-[11px] text-vt-ink"
            />
            {kmlError && <p className="text-xs font-bold text-red-600">{kmlError}</p>}
            <div className="flex gap-2">
              <button type="button" onClick={() => setShowKml(false)} className="flex-1 rounded-full border border-vt-line py-2 text-xs font-bold">
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyKey === 'kml'}
                className="flex-1 rounded-full bg-vt-orange py-2 text-xs font-bold text-white disabled:opacity-50"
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
              setBusyKey('save-poi');
              try {
                const payload = {
                  ...poiForm,
                  lat: Number(poiForm.lat),
                  lng: Number(poiForm.lng),
                  toleranceM: Number(poiForm.toleranceM),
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
            className="vt-card max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-vt-ink">
                {editingPoiId ? 'Edit Point of Interest (POI)' : 'Add Point of Interest (POI)'}
              </h3>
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
                  className="rounded-full bg-vt-green px-3 py-1.5 text-xs font-bold text-white disabled:opacity-60"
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

            <input
              required
              aria-label="POI Name"
              placeholder="POI Name *"
              value={poiForm.name}
              onChange={(e) => setPoiForm({ ...poiForm, name: e.target.value })}
              className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
            />
            <select
              aria-label="POI Category"
              value={poiForm.category}
              onChange={(e) => setPoiForm({ ...poiForm, category: e.target.value })}
              className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
            >
              {POI_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-3 gap-2">
              <input
                required
                type="number"
                step="any"
                min={-90}
                max={90}
                aria-label="POI Latitude"
                value={poiForm.lat}
                onChange={(e) => setPoiForm({ ...poiForm, lat: Number(e.target.value) })}
                placeholder="Latitude"
                className="vt-pill-input px-3 py-2 text-xs text-vt-ink"
              />
              <input
                required
                type="number"
                step="any"
                min={-180}
                max={180}
                aria-label="POI Longitude"
                value={poiForm.lng}
                onChange={(e) => setPoiForm({ ...poiForm, lng: Number(e.target.value) })}
                placeholder="Longitude"
                className="vt-pill-input px-3 py-2 text-xs text-vt-ink"
              />
              <input
                required
                type="number"
                min={10}
                max={5000}
                aria-label="POI Tolerance meters"
                value={poiForm.toleranceM}
                onChange={(e) => setPoiForm({ ...poiForm, toleranceM: Number(e.target.value) })}
                placeholder="Tol (m)"
                title="Tolerance (m)"
                className="vt-pill-input px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <input
              aria-label="POI Address"
              placeholder="Address / Landmark"
              value={poiForm.address}
              onChange={(e) => setPoiForm({ ...poiForm, address: e.target.value })}
              className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
            />
            {poiError && <p className="text-xs font-bold text-red-600">{poiError}</p>}
            <button
              type="submit"
              disabled={busyKey === 'save-poi'}
              className="w-full rounded-full bg-vt-orange py-2.5 text-xs font-bold text-white disabled:opacity-50"
            >
              {busyKey === 'save-poi' ? 'Saving...' : editingPoiId ? 'Save Changes' : 'Save POI'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
