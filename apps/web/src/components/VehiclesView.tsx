'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bike,
  Bus,
  Car,
  ChevronDown,
  Clock,
  Lock,
  MapPin,
  MoreHorizontal,
  Navigation,
  ParkingSquare,
  PieChart as PieChartIcon,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Thermometer,
  Truck,
  WifiOff,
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

function pctLabel(count: number, total: number): string {
  if (total <= 0) return '0%';
  return `${Math.round((count / total) * 100)}%`;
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

  const hasActiveFilters = query.trim() !== '' || statusFilter !== 'ALL' || groupFilter !== 'ALL' || sortKey !== 'DEFAULT';

  const donutData = [
    { name: 'Moving', value: counts.MOVING, color: '#0e7a3d' },
    { name: 'Idle', value: counts.IDLE, color: '#f2790d' },
    { name: 'Parked', value: counts.PARKED, color: '#1976d2' },
    { name: 'No Data', value: counts.NO_DATA, color: '#dc2626' },
    { name: 'Expired', value: counts.EXPIRED, color: '#64748b' },
    { name: 'Disabled', value: counts.DISABLED, color: '#94a3b8' },
  ].filter((d) => d.value > 0);

  const tabs = [
    { key: 'ALL', label: t.all, count: counts.ALL, dot: '#0f172a' },
    { key: 'MOVING', label: t.moving, count: counts.MOVING, dot: '#0e7a3d' },
    { key: 'IDLE', label: t.idle, count: counts.IDLE, dot: '#f2790d' },
    { key: 'PARKED', label: t.parked, count: counts.PARKED, dot: '#1976d2' },
    { key: 'NO_DATA', label: t.noData, count: counts.NO_DATA, dot: '#dc2626' },
    { key: 'EXPIRED', label: t.expired, count: counts.EXPIRED, dot: '#64748b' },
    ...(counts.DISABLED > 0 || statusFilter === 'DISABLED'
      ? [{ key: 'DISABLED', label: 'Disabled', count: counts.DISABLED, dot: '#94a3b8' }]
      : []),
    ...(mode === 'BUSINESS' ? [{ key: 'AIS140', label: 'AIS-140', count: counts.AIS140, dot: '#d9660a' }] : []),
  ];

  const kpiCards = [
    {
      key: 'MOVING',
      label: 'Moving Now',
      value: counts.MOVING,
      pct: pctLabel(counts.MOVING, counts.ALL),
      icon: Activity,
      cardClass: 'border-emerald-200/80 bg-emerald-50/70 hover:border-emerald-400 dark:border-emerald-900/60 dark:bg-emerald-950/25',
      ringClass: 'ring-2 ring-vt-green',
      iconClass: 'bg-vt-green text-white',
      numClass: 'text-vt-green',
    },
    {
      key: 'IDLE',
      label: 'Idle / Engine ON',
      value: counts.IDLE,
      pct: pctLabel(counts.IDLE, counts.ALL),
      icon: Clock,
      cardClass: 'border-amber-200/80 bg-amber-50/70 hover:border-amber-400 dark:border-amber-900/60 dark:bg-amber-950/25',
      ringClass: 'ring-2 ring-vt-orange',
      iconClass: 'bg-vt-orange text-white',
      numClass: 'text-vt-orange',
    },
    {
      key: 'PARKED',
      label: 'Parked Safe',
      value: counts.PARKED,
      pct: pctLabel(counts.PARKED, counts.ALL),
      icon: ParkingSquare,
      cardClass: 'border-blue-200/80 bg-blue-50/70 hover:border-blue-400 dark:border-blue-900/60 dark:bg-blue-950/25',
      ringClass: 'ring-2 ring-[#1976d2]',
      iconClass: 'bg-[#1976d2] text-white',
      numClass: 'text-[#1976d2] dark:text-blue-400',
    },
    {
      key: 'NO_DATA',
      label: 'Offline / No Data',
      value: counts.NO_DATA,
      pct: pctLabel(counts.NO_DATA, counts.ALL),
      icon: WifiOff,
      cardClass: 'border-red-200/80 bg-red-50/70 hover:border-red-400 dark:border-red-900/60 dark:bg-red-950/25',
      ringClass: 'ring-2 ring-red-500',
      iconClass: 'bg-red-600 text-white',
      numClass: 'text-red-600 dark:text-red-400',
    },
    {
      key: 'AIS140',
      label: 'AIS-140 / NavIC',
      value: counts.AIS140,
      pct: pctLabel(counts.AIS140, counts.ALL),
      icon: ShieldCheck,
      cardClass: 'border-orange-200/80 bg-orange-50/60 hover:border-orange-400 dark:border-orange-900/60 dark:bg-orange-950/25',
      ringClass: 'ring-2 ring-vt-orange',
      iconClass: 'bg-[#d9660a] text-white',
      numClass: 'text-[#b45309] dark:text-amber-300',
    },
  ];

  const resetAllFilters = () => {
    setQuery('');
    setStatusFilter('ALL');
    setGroupFilter('ALL');
    setSortKey('DEFAULT');
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 pb-24 pt-4 sm:px-5 md:pb-8">
      {/* Executive Fleet Summary Card (Donut with centered total + 5 balanced semantic KPIs) */}
      {showDonut && mode === 'BUSINESS' && (
        <div className="vt-card grid grid-cols-1 items-center gap-5 p-4 sm:p-5 lg:grid-cols-[210px_1fr]">
          <div className="relative mx-auto flex h-36 w-36 items-center justify-center">
            {donutData.length === 0 ? (
              <span className="text-xs font-semibold text-vt-muted">No vehicles</span>
            ) : (
              <>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={donutData}
                      dataKey="value"
                      innerRadius={44}
                      outerRadius={64}
                      paddingAngle={2.5}
                      stroke="none"
                    >
                      {donutData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #e2ece5',
                        fontSize: '12px',
                        fontWeight: 600,
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="font-display text-2xl font-extrabold leading-none text-vt-ink">{counts.ALL}</span>
                  <span className="mt-0.5 text-[9px] font-bold uppercase tracking-wider text-vt-muted">Fleet</span>
                </div>
              </>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            {kpiCards.map((k) => {
              const Icon = k.icon;
              const active = statusFilter === k.key;
              return (
                <button
                  key={k.key}
                  type="button"
                  onClick={() => setStatusFilter(active ? 'ALL' : k.key)}
                  className={`flex flex-col justify-between rounded-2xl border p-3.5 text-left transition hover:-translate-y-0.5 hover:shadow-sm ${k.cardClass} ${
                    active ? k.ringClass : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`inline-flex h-8 w-8 items-center justify-center rounded-xl shadow-sm ${k.iconClass}`}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="rounded-full bg-white/75 px-2 py-0.5 text-[10px] font-extrabold text-slate-600 dark:bg-black/30 dark:text-slate-300">
                      {k.pct}
                    </span>
                  </div>
                  <div className="mt-3">
                    <div className={`font-display text-2xl font-extrabold leading-none ${k.numClass}`}>{k.value}</div>
                    <div className="mt-1 text-[11px] font-semibold text-vt-muted">{k.label}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Cohesive Fleet Control Toolbar */}
      <div className="vt-card flex flex-col gap-2.5 p-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 items-center gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 focus-within:border-vt-green sm:max-w-md">
          <Search className="h-4 w-4 shrink-0 text-vt-muted" />
          <input
            id="vt-veh-search"
            aria-label="Search vehicles"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchPlaceholder}
            className="w-full bg-transparent text-xs font-medium text-vt-ink placeholder:text-vt-muted focus:outline-none sm:text-sm"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search">
              <X className="h-4 w-4 text-vt-muted hover:text-vt-ink" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:flex-none">
            <select
              id="vt-veh-group-filter"
              aria-label="Filter by group"
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3.5 pr-8 text-xs font-bold text-vt-ink focus:border-vt-green focus:outline-none"
            >
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g === 'ALL' ? 'All Groups' : g}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
          </div>

          <div className="relative flex-1 sm:flex-none">
            <select
              id="vt-veh-sort"
              aria-label="Sort vehicles"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as SortKey)}
              className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3.5 pr-8 text-xs font-bold text-vt-ink focus:border-vt-green focus:outline-none"
            >
              <option value="DEFAULT">Sort: Default</option>
              <option value="SPEED_DESC">Highest Speed</option>
              <option value="KM_DESC">Most KM Today</option>
              <option value="RECENT">Most Recent</option>
              <option value="REG_ASC">Reg # (A–Z)</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex h-9 items-center gap-1 rounded-xl border border-vt-line bg-vt-surface2 px-3 text-xs font-bold text-vt-muted hover:border-red-300 hover:text-red-600"
              title="Reset filters"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </button>
          )}

          <span className="hidden rounded-xl bg-vt-surface2 px-2.5 py-2 text-[11px] font-bold text-vt-muted lg:inline-block">
            {filtered.length} / {vehicles.length}
          </span>

          {mode === 'BUSINESS' && (
            <button
              type="button"
              onClick={() => setShowDonut((s) => !s)}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition ${
                showDonut ? 'border-vt-green bg-vt-greenSoft text-vt-green' : 'border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink'
              }`}
              title="Toggle Fleet Summary"
              aria-label="Toggle Fleet Status Donut"
            >
              <PieChartIcon className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenAddVehicle}
            className="flex h-9 shrink-0 items-center gap-1 rounded-xl bg-vt-orange px-3.5 text-xs font-bold text-white shadow-sm hover:bg-vt-orange2 sm:hidden"
          >
            <Plus className="h-4 w-4" /> Add
          </button>
        </div>
      </div>

      {/* Main Vehicle List Container with Integrated Flush Status Tabs */}
      <div className="vt-card overflow-hidden">
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto border-b border-vt-line bg-vt-surface2/60 px-3 py-2">
          {tabs.map((tab) => {
            const active = statusFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatusFilter(tab.key)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                  active
                    ? 'bg-vt-green text-white shadow-sm'
                    : 'text-vt-muted hover:bg-vt-card hover:text-vt-ink'
                }`}
              >
                {tab.key !== 'ALL' && (
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: active ? '#ffffff' : tab.dot }}
                  />
                )}
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 font-display text-[11px] font-extrabold ${
                    active ? 'bg-white/20 text-white' : 'bg-vt-card text-vt-ink'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {filtered.length === 0 ? (
          <div className="space-y-2 p-12 text-center">
            <p className="text-sm font-semibold text-vt-ink">No vehicles match your current filters.</p>
            <p className="text-xs text-vt-muted">Try clearing your search or switching back to All vehicles.</p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="mt-2 inline-flex items-center gap-1 rounded-full bg-vt-green px-4 py-1.5 text-xs font-bold text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Show All Vehicles
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-vt-line">
            {filtered.map((v) => {
              const col = statusColor(v.status);
              const liveRec = isLiveRecording(v);
              const primaryLoc = v.telemetry.geofenceRelative || v.telemetry.address || 'Awaiting first GPS fix';
              const hasDistinctAddress =
                Boolean(v.telemetry.address) &&
                v.telemetry.address.trim().toLowerCase() !== primaryLoc.trim().toLowerCase();
              const driverLabel =
                v.driverName && v.driverName !== 'Unassigned' ? `Driver: ${v.driverName}` : 'No driver assigned';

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
                  style={{ borderLeftColor: col }}
                  className="group flex cursor-pointer flex-col gap-3 border-l-[3px] p-3.5 transition hover:bg-vt-surface2/80 focus:bg-vt-surface2 focus:outline-none sm:px-4 sm:py-3.5 lg:flex-row lg:items-center lg:gap-5"
                >
                  {/* Left: Icon + IND Plate + Badges + Alias */}
                  <div className="flex min-w-[260px] items-center gap-3.5">
                    <div className="relative shrink-0">
                      <div
                        className="flex h-11 w-11 items-center justify-center rounded-2xl text-white shadow-sm"
                        style={{ backgroundColor: col }}
                      >
                        <VehicleIcon category={v.category} />
                      </div>
                      {v.status === 'MOVING' && (
                        <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-vt-card bg-emerald-500">
                          <span className="block h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                        </span>
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-stretch overflow-hidden rounded-md border border-slate-300 bg-white shadow-xs dark:border-slate-600 dark:bg-slate-900">
                          <span className="flex items-center bg-[#1F4FA3] px-1 text-[7px] font-extrabold text-white">IND</span>
                          <span className="px-1.5 py-0.5 font-display text-xs font-extrabold tracking-wide text-slate-900 dark:text-slate-100">
                            {v.regNumber}
                          </span>
                        </span>
                        {liveRec ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-red-600 px-1.5 py-0.5 text-[9px] font-extrabold text-white">
                            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> REC
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-md bg-slate-200 px-1.5 py-0.5 text-[9px] font-extrabold text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                            {v.status === 'EXPIRED' ? 'EXPIRED' : v.status === 'DISABLED' ? 'DISABLED' : 'OFFLINE'}
                          </span>
                        )}
                        {v.isAis140 && (
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-vt-orangeSoft px-1.5 py-0.5 text-[9px] font-bold text-[#9a4600] dark:text-[#ffb066]">
                            <ShieldCheck className="h-2.5 w-2.5" /> AIS-140
                          </span>
                        )}
                        {v.immobilized && <Lock className="h-3.5 w-3.5 text-red-600" aria-label="Immobilized" />}
                        {v.safeParking.enabled && <ParkingSquare className="h-3.5 w-3.5 text-vt-orange" aria-label="Safe Parking ON" />}
                      </div>
                      <p className="mt-1 truncate text-xs text-vt-muted">
                        <span className="font-semibold text-vt-ink/85">{v.alias}</span> · {v.category.replace('_', ' ')} ·{' '}
                        {v.groupName}
                      </p>
                    </div>
                  </div>

                  {/* Center: Deduplicated Location + Smart Metadata Subtitle */}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1976d2] group-hover:underline dark:text-blue-400">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-vt-orange" />
                      <span className="truncate">{primaryLoc}</span>
                    </div>
                    <p className="truncate pl-5 text-[11px] text-vt-muted">
                      {hasDistinctAddress
                        ? v.telemetry.address
                        : `${driverLabel} · ${v.protocol} · ${v.simProvider}`}
                    </p>
                  </div>

                  {/* Right: Telemetry Chips + Divider + KPI Stats + Quick Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-3 lg:min-w-[360px] lg:justify-end">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${statusBgClass(v.status)}`}>
                        {v.status === 'MOVING' ? `${Math.round(v.telemetry.speedKmph)} km/h` : v.status}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          v.telemetry.ignition
                            ? 'bg-vt-greenSoft text-vt-green'
                            : 'border border-vt-line bg-vt-surface2 text-vt-muted'
                        }`}
                      >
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

                    <div className="flex items-center gap-3 lg:border-l lg:border-vt-line lg:pl-4">
                      <div className="text-right">
                        <div className="font-display text-sm font-extrabold leading-tight text-vt-ink">
                          {v.todayKm.toFixed(1)} <span className="text-[10px] font-bold text-vt-muted">km</span>
                        </div>
                        <div className="text-[10px] font-medium text-vt-muted">
                          {formatMinutes(v.todayMovingMin)} · {formatAgo(v.lastUpdate)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectVehicle(v);
                          }}
                          className="hidden h-8 w-8 items-center justify-center rounded-full border border-vt-line bg-vt-card text-vt-green transition hover:border-vt-green hover:bg-vt-green hover:text-white sm:flex"
                          title={`Track ${v.regNumber} on Map`}
                          aria-label={`Track ${v.regNumber} on Map`}
                        >
                          <Navigation className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenQuickSheet(v);
                          }}
                          className="flex h-8 w-8 items-center justify-center rounded-full border border-vt-line bg-vt-card text-vt-ink transition hover:border-vt-green hover:bg-vt-greenSoft"
                          title={`Quick actions for ${v.regNumber}`}
                          aria-label={`Quick actions for ${v.regNumber}`}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                      </div>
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
