'use client';

import { useEffect, useMemo, useState } from 'react';
import { CarFront, FileBarChart2, Search, Waypoints, X } from 'lucide-react';
import type { Geofence, ReportCatalogGroup, TabKey, Vehicle } from '@/lib/types';
import { apiFetch } from '@/lib/api';

interface CommandPaletteProps {
  vehicles: Vehicle[];
  geofences: Geofence[];
  reportCatalog: ReportCatalogGroup[];
  onClose: () => void;
  onJumpVehicle: (v: Vehicle) => void;
  onJumpTab: (tab: TabKey) => void;
  onJumpReport?: (reportKey: string) => void;
}

/** Uffizio-inspired global Ctrl+K quick screen & entity search */
export default function CommandPalette({
  vehicles,
  geofences,
  reportCatalog,
  onClose,
  onJumpVehicle,
  onJumpTab,
  onJumpReport,
}: CommandPaletteProps) {
  const [q, setQ] = useState('');
  const [remoteVehicles, setRemoteVehicles] = useState<{ id: string; regNumber: string; alias: string; status: string }[] | null>(null);

  // Query live backend /api/search with debounce; falls back cleanly to local arrays
  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setRemoteVehicles(null);
      return;
    }
    const timer = setTimeout(() => {
      apiFetch<{ vehicles: { id: string; regNumber: string; alias: string; status: string }[] }>(
        `/api/search?q=${encodeURIComponent(query)}`
      )
        .then((res) => setRemoteVehicles(res.vehicles))
        .catch(() => setRemoteVehicles(null));
    }, 180);
    return () => clearTimeout(timer);
  }, [q]);

  const results = useMemo(() => {
    const query = q.trim().toLowerCase();
    const vList = remoteVehicles
      ? remoteVehicles
          .map((rv) => vehicles.find((v) => v.id === rv.id))
          .filter((v): v is Vehicle => Boolean(v))
          .slice(0, 5)
      : vehicles
          .filter((v) => !query || v.regNumber.toLowerCase().includes(query) || v.alias.toLowerCase().includes(query) || v.imei.includes(query))
          .slice(0, 5);
    const gList = geofences
      .filter((g) => !query || g.name.toLowerCase().includes(query) || g.code.toLowerCase().includes(query))
      .slice(0, 3);
    const rList = reportCatalog
      .flatMap((grp) => grp.items.map((it) => ({ ...it, group: grp.group })))
      .filter((r) => !query || r.label.toLowerCase().includes(query) || r.group.toLowerCase().includes(query))
      .slice(0, 4);
    return { vList, gList, rList };
  }, [q, vehicles, geofences, reportCatalog, remoteVehicles]);

  return (
    <div className="fixed inset-0 z-[1100] flex items-start justify-center bg-black/50 p-4 pt-16 backdrop-blur-sm sm:pt-20" onClick={onClose}>
      <div className="vt-card w-full max-w-xl overflow-hidden shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-vt-line px-4 py-3">
          <Search className="h-4 w-4 text-vt-green" />
          <input
            autoFocus
            aria-label="Global quick search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Jump to vehicle, IMEI, geofence, or report..."
            className="w-full bg-transparent text-sm text-vt-ink focus:outline-none"
          />
          <kbd className="hidden rounded border border-vt-line bg-vt-surface2 px-1.5 py-0.5 text-[10px] font-bold text-vt-muted sm:inline">ESC</kbd>
          <button type="button" onClick={onClose} aria-label="Close search"><X className="h-4 w-4 text-vt-muted hover:text-vt-ink" /></button>
        </div>

        <div className="max-h-[60vh] space-y-3 overflow-y-auto overscroll-contain p-3">
          {results.vList.length === 0 && results.gList.length === 0 && results.rList.length === 0 && (
            <div className="p-6 text-center text-xs text-vt-muted">
              No matching vehicles, geofences, or reports for &ldquo;{q}&rdquo;.
            </div>
          )}
          {results.vList.length > 0 && (
            <div>
              <div className="mb-1 px-2 text-[10px] font-bold uppercase tracking-wider text-vt-muted">Vehicles</div>
              {results.vList.map((v) => (
                <button
                  key={v.id}
                  onClick={() => {
                    onJumpVehicle(v);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs hover:bg-vt-greenSoft"
                >
                  <span className="flex items-center gap-2 font-bold text-vt-ink">
                    <CarFront className="h-3.5 w-3.5 text-vt-green" /> {v.regNumber} · {v.alias}
                  </span>
                  <span className="text-[10px] font-bold text-vt-muted">{v.status}</span>
                </button>
              ))}
            </div>
          )}

          {results.gList.length > 0 && (
            <div>
              <div className="mb-1 px-2 text-[10px] font-bold uppercase tracking-wider text-vt-muted">GeoFences</div>
              {results.gList.map((g) => (
                <button
                  key={g.id}
                  onClick={() => {
                    onJumpTab('geofences');
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs hover:bg-vt-greenSoft"
                >
                  <span className="flex items-center gap-2 font-bold text-vt-ink">
                    <Waypoints className="h-3.5 w-3.5 text-vt-orange" /> {g.name}
                  </span>
                  <span className="text-[10px] text-vt-muted">{g.category}</span>
                </button>
              ))}
            </div>
          )}

          {results.rList.length > 0 && (
            <div>
              <div className="mb-1 px-2 text-[10px] font-bold uppercase tracking-wider text-vt-muted">Reports</div>
              {results.rList.map((r) => (
                <button
                  key={r.key}
                  onClick={() => {
                    if (onJumpReport) onJumpReport(r.key);
                    else onJumpTab('reports');
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs hover:bg-vt-greenSoft"
                >
                  <span className="flex items-center gap-2 font-bold text-vt-ink">
                    <FileBarChart2 className="h-3.5 w-3.5 text-[#1976d2]" /> {r.label}
                  </span>
                  <span className="text-[10px] text-vt-muted">{r.group}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
