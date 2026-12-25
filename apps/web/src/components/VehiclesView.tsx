'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Bike,
  Bus,
  Car,
  Lock,
  MoreHorizontal,
  ParkingSquare,
  PieChart as PieChartIcon,
  Plus,
  Search,
  ShieldCheck,
  Thermometer,
  Truck,
  X,
  Zap,
} from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { LangKey, UserMode, Vehicle } from '@/lib/types';
import { DICT } from '@/lib/i18n';
import { formatAgo, formatMinutes, statusBgClass, statusColor } from '@/lib/format';

interface VehiclesViewProps {
  vehicles: Vehicle[];
  lang: LangKey;
  mode: UserMode;
  onSelectVehicle: (v: Vehicle) => void;
  onOpenQuickSheet: (v: Vehicle) => void;
  onOpenAddVehicle: () => void;
}

type SortKey = 'DEFAULT' | 'SPEED_DESC' | 'KM_DESC' | 'RECENT' | 'REG_ASC';

function VehicleIcon({ category }: { category: Vehicle['category'] }) {
  switch (category) {
    case 'BIKE':
      return <Bike className="h-5 w-5" />;
    case 'BUS':
    case 'SCHOOL_BUS':
      return <Bus className="h-5 w-5" />;
    case 'TRUCK':
    case 'TEMP_VAN':
      return <Truck className="h-5 w-5" />;
    case 'EV':
      return <Zap className="h-5 w-5" />;
    default:
      return <Car className="h-5 w-5" />;
  }
}

function isLiveRecording(v: Vehicle): boolean {
  if (v.status !== 'MOVING' && v.status !== 'IDLE' && v.status !== 'PARKED') return false;
  const ageMs = Date.now() - new Date(v.lastUpdate).getTime();
  return Number.isFinite(ageMs) && ageMs < 15 * 60_000;
}

export default function VehiclesView({
  vehicles,
  lang,
  mode,
  onSelectVehicle,
  onOpenQuickSheet,
  onOpenAddVehicle,
}: VehiclesViewProps) {
  const t = DICT[lang];
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('DEFAULT');
  const [showDonut, setShowDonut] = useState(true);

  const groups = useMemo(() => {
    const s = new Set(vehicles.map((v) => v.groupName));
    return ['ALL', ...Array.from(s)];
  }, [vehicles]);

  // Reset groupFilter automatically if its last vehicle was deleted/reassigned
  useEffect(() => {
    if (groupFilter !== 'ALL' && !groups.includes(groupFilter)) {
      setGroupFilter('ALL');
    }
  }, [groups, groupFilter]);

  const counts = useMemo(
    () => ({
      ALL: vehicles.length,
      MOVING: vehicles.filter((v) => v.status === 'MOVING').length,
      IDLE: vehicles.filter((v) => v.status === 'IDLE').length,
      PARKED: vehicles.filter((v) => v.status === 'PARKED').length,
      NO_DATA: vehicles.filter((v) => v.status === 'NO_DATA').length,
      EXPIRED: vehicles.filter((v) => v.status === 'EXPIRED').length,
      DISABLED: vehicles.filter((v) => v.status === 'DISABLED').length,
      AIS140: vehicles.filter((v) => v.isAis140).length,
    }),
    [vehicles]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = vehicles.filter((v) => {
      const matchQ =
        !q ||
        v.regNumber.toLowerCase().includes(q) ||
        v.alias.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q) ||
        v.imei.includes(q) ||
        (v.driverName || '').toLowerCase().includes(q);
      const matchS =
        statusFilter === 'ALL' ||
        (statusFilter === 'AIS140' ? v.isAis140 : v.status === statusFilter);
      const matchG = groupFilter === 'ALL' || v.groupName === groupFilter;
      return matchQ && matchS && matchG;
    });

    if (sortKey === 'SPEED_DESC') return [...list].sort((a, b) => b.telemetry.speedKmph - a.telemetry.speedKmph);
    if (sortKey === 'KM_DESC') return [...list].sort((a, b) => b.todayKm - a.todayKm);
    if (sortKey === 'RECENT') return [...list].sort((a, b) => new Date(b.lastUpdate).getTime() - new Date(a.lastUpdate).getTime());
    if (sortKey === 'REG_ASC') return [...list].sort((a, b) => a.regNumber.localeCompare(b.regNumber));
    return list;
  }, [vehicles, query, statusFilter, groupFilter, sortKey]);

  const donutData = [
    { name: 'Moving', value: counts.MOVING, color: '#0e7a3d' },
    { name: 'Idle', value: counts.IDLE, color: '#f2790d' },
    { name: 'Parked', value: counts.PARKED, color: '#1976d2' },
    { name: 'No Data', value: counts.NO_DATA, color: '#dc2626' },
    { name: 'Expired', value: counts.EXPIRED, color: '#64748b' },
    { name: 'Disabled', value: counts.DISABLED, color: '#94a3b8' },
  ].filter((d) => d.value > 0);

  const tabs = [
    { key: 'ALL', label: t.all, count: counts.ALL },
    { key: 'MOVING', label: t.moving, count: counts.MOVING },
    { key: 'IDLE', label: t.idle, count: counts.IDLE },
    { key: 'PARKED', label: t.parked, count: counts.PARKED },
    { key: 'NO_DATA', label: t.noData, count: counts.NO_DATA },
    { key: 'EXPIRED', label: t.expired, count: counts.EXPIRED },
    ...(counts.DISABLED > 0 || statusFilter === 'DISABLED' ? [{ key: 'DISABLED', label: 'Disabled', count: counts.DISABLED }] : []),
    ...(mode === 'BUSINESS' ? [{ key: 'AIS140', label: 'AIS-140', count: counts.AIS140 }] : []),
  ];

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 pb-24 pt-4 sm:px-5 md:pb-8">
      {/* Dual Capsule Search + Group + Sort Bar */}
      <div className="flex flex-col items-stretch justify-center gap-2.5 sm:flex-row sm:items-center">
        <div className="vt-pill-input flex flex-1 items-center gap-2 px-4 py-2.5 sm:max-w-md">
          <Search className="h-4 w-4 shrink-0 text-vt-muted" />
          <input
            id="vt-veh-search"
            aria-label="Search vehicles"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchPlaceholder}
            className="w-full bg-transparent text-sm text-vt-ink placeholder:text-vt-muted focus:outline-none"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search">
              <X className="h-4 w-4 text-vt-muted hover:text-vt-ink" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            id="vt-veh-group-filter"
            aria-label="Filter by group"
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className="vt-pill-input flex-1 px-4 py-2.5 text-xs font-semibold text-vt-ink sm:flex-none"
          >
            {groups.map((g) => (
              <option key={g} value={g}>
                {g === 'ALL' ? 'All Groups' : g}
              </option>
            ))}
          </select>

          <select
            id="vt-veh-sort"
            aria-label="Sort vehicles"
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            className="vt-pill-input flex-1 px-3.5 py-2.5 text-xs font-semibold text-vt-ink sm:flex-none"
          >
            <option value="DEFAULT">Sort: Default</option>
            <option value="SPEED_DESC">Sort: Highest Speed</option>
            <option value="KM_DESC">Sort: Most KM Today</option>
            <option value="RECENT">Sort: Most Recent</option>
            <option value="REG_ASC">Sort: Reg # (A–Z)</option>
          </select>

          {mode === 'BUSINESS' && (
            <button
              type="button"
              onClick={() => setShowDonut((s) => !s)}
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition ${
                showDonut ? 'border-vt-green bg-vt-greenSoft text-vt-green' : 'border-vt-line bg-vt-card text-vt-muted'
              }`}
              title="Toggle Fleet Status Donut"
              aria-label="Toggle Fleet Status Donut"
            >
              <PieChartIcon className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenAddVehicle}
            className="flex h-10 shrink-0 items-center gap-1 rounded-full bg-vt-orange px-4 text-xs font-bold text-white shadow-sm hover:bg-vt-orange2 sm:hidden"
          >
            <Plus className="h-4 w-4" /> Add
          </button>
        </div>
      </div>

      {/* Status Donut Strip with clickable quick filters */}
      {showDonut && mode === 'BUSINESS' && (
        <div className="vt-card grid grid-cols-1 items-center gap-4 p-4 sm:grid-cols-[200px_1fr]">
          <div className="mx-auto flex h-32 w-40 items-center justify-center">
            {donutData.length === 0 ? (
              <span className="text-xs font-semibold text-vt-muted">No vehicles</span>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={donutData} dataKey="value" innerRadius={34} outerRadius={54} paddingAngle={3}>
                    {donutData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <button type="button" onClick={() => setStatusFilter('MOVING')} className="rounded-xl bg-vt-greenSoft p-3 text-left transition hover:ring-2 hover:ring-vt-green/40">
              <div className="text-[11px] font-semibold text-vt-muted">Moving Now</div>
              <div className="font-display text-2xl font-bold text-vt-green">{counts.MOVING}</div>
            </button>
            <button type="button" onClick={() => setStatusFilter('IDLE')} className="rounded-xl bg-vt-orangeSoft p-3 text-left transition hover:ring-2 hover:ring-vt-orange/40">
              <div className="text-[11px] font-semibold text-vt-muted">Idle / Engine ON</div>
              <div className="font-display text-2xl font-bold text-vt-orange">{counts.IDLE}</div>
            </button>
            <button type="button" onClick={() => setStatusFilter('PARKED')} className="rounded-xl bg-blue-50 p-3 text-left transition hover:ring-2 hover:ring-blue-400/40 dark:bg-blue-950/40">
              <div className="text-[11px] font-semibold text-vt-muted">Parked Safe</div>
              <div className="font-display text-2xl font-bold text-[#1976d2] dark:text-blue-400">{counts.PARKED}</div>
            </button>
            <button type="button" onClick={() => setStatusFilter('AIS140')} className="rounded-xl bg-red-50 p-3 text-left transition hover:ring-2 hover:ring-red-400/40 dark:bg-red-950/40">
              <div className="text-[11px] font-semibold text-vt-muted">AIS-140 / NavIC</div>
              <div className="font-display text-2xl font-bold text-vt-ink">{counts.AIS140}</div>
            </button>
          </div>
        </div>
      )}

      {/* Centered Underline Status Counters */}
      <div className="no-scrollbar flex items-center justify-start gap-2 overflow-x-auto border-b border-vt-line sm:justify-center sm:gap-5">
        {tabs.map((tab) => {
          const active = statusFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`relative shrink-0 px-3 pb-2.5 pt-1 text-center transition ${
                active ? 'text-vt-green' : 'text-vt-muted hover:text-vt-ink'
              }`}
            >
              <div className="text-xs font-bold">{tab.label}</div>
              <div className="font-display text-sm font-extrabold">{tab.count}</div>
              {active && <span className="absolute bottom-0 left-1 right-1 h-[3px] rounded-t-full bg-vt-green" />}
            </button>
          );
        })}
      </div>

      {/* Responsive List */}
      <div className="vt-card overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-vt-muted">No vehicles match your search/filter.</div>
        ) : (
          <div className="divide-y divide-vt-line">
            {filtered.map((v) => {
              const col = statusColor(v.status);
              const liveRec = isLiveRecording(v);
              return (
                <div
                  key={v.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectVehicle(v)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectVehicle(v);
                    }
                  }}
                  className="flex cursor-pointer flex-col gap-3 p-3.5 transition hover:bg-vt-surface2 focus:bg-vt-surface2 focus:outline-none sm:p-4 lg:flex-row lg:items-center lg:gap-4"
                >
                  {/* Icon + Reg + Alias */}
                  <div className="flex min-w-[230px] items-center gap-3">
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white shadow-sm"
                      style={{ backgroundColor: col }}
                    >
                      <VehicleIcon category={v.category} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {liveRec ? (
                          <span className="inline-flex items-center gap-1 rounded bg-red-600 px-1.5 py-0.5 text-[9px] font-extrabold text-white">
                            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> REC
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded bg-slate-500/20 px-1.5 py-0.5 text-[9px] font-extrabold text-slate-600 dark:text-slate-300">
                            {v.status === 'EXPIRED' ? 'EXPIRED' : v.status === 'DISABLED' ? 'DISABLED' : 'OFFLINE'}
                          </span>
                        )}
                        <span className="font-display text-sm font-bold text-vt-ink">{v.regNumber}</span>
                        {v.isAis140 && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-vt-orangeSoft px-1.5 py-0.5 text-[9px] font-bold text-[#9a4600] dark:text-[#ffb066]">
                            <ShieldCheck className="h-2.5 w-2.5" /> AIS-140
                          </span>
                        )}
                        {v.immobilized && <Lock className="h-3.5 w-3.5 text-red-600" />}
                        {v.safeParking.enabled && <ParkingSquare className="h-3.5 w-3.5 text-vt-orange" />}
                      </div>
                      <p className="truncate text-xs text-vt-muted">
                        {v.alias} · {v.category.replace('_', ' ')}
                      </p>
                    </div>
                  </div>

                  {/* Geofence-Relative Location */}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[#1976d2] dark:text-blue-400">
                      {v.telemetry.geofenceRelative || v.telemetry.address}
                    </p>
                    <p className="truncate text-[11px] text-vt-muted">{v.telemetry.address}</p>
                  </div>

                  {/* Status + Speed + Sensors + Freshness */}
                  <div className="flex flex-wrap items-center justify-between gap-2 lg:min-w-[260px] lg:justify-end">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${statusBgClass(v.status)}`}>
                        {v.status === 'MOVING' ? `${Math.round(v.telemetry.speedKmph)} km/h` : v.status}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${v.telemetry.ignition ? 'bg-vt-greenSoft text-vt-green' : 'border border-vt-line bg-vt-surface2 text-vt-muted'}`}>
                        IGN {v.telemetry.ignition ? 'ON' : 'OFF'}
                      </span>
                      {v.telemetry.tempC != null && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:bg-sky-950/40 dark:text-sky-300">
                          <Thermometer className="h-2.5 w-2.5" /> {v.telemetry.tempC}°C
                        </span>
                      )}
                      {v.telemetry.socPct != null && (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                          EV {v.telemetry.socPct}%
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <div className="font-display text-xs font-bold text-vt-ink">Today: {v.todayKm.toFixed(1)} km</div>
                        <div className="text-[10px] text-vt-muted">
                          {formatMinutes(v.todayMovingMin)} run · {formatAgo(v.lastUpdate)}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenQuickSheet(v);
                        }}
                        className="flex h-9 w-9 items-center justify-center rounded-full border border-vt-line bg-vt-surface2 text-vt-ink transition hover:border-vt-green hover:bg-vt-greenSoft"
                        aria-label={`Quick actions for ${v.regNumber}`}
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
