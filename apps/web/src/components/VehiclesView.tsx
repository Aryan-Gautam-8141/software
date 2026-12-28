'use client';

import { useEffect, useId, useMemo, useState } from 'react';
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

function pctDecimal(count: number, total: number): string {
  if (total <= 0) return '0%';
  const val = (count / total) * 100;
  return Number.isInteger(val) ? `${val}%` : `${val.toFixed(1)}%`;
}

function describeDonutArc(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startDeg: number,
  endDeg: number
): string {
  const sweep = endDeg - startDeg;
  if (sweep <= 0.1) return '';
  const rad = (deg: number) => ((deg - 90) * Math.PI) / 180;
  const x1 = cx + outerR * Math.cos(rad(startDeg));
  const y1 = cy + outerR * Math.sin(rad(startDeg));
  const x2 = cx + outerR * Math.cos(rad(endDeg));
  const y2 = cy + outerR * Math.sin(rad(endDeg));
  const x3 = cx + innerR * Math.cos(rad(endDeg));
  const y3 = cy + innerR * Math.sin(rad(endDeg));
  const x4 = cx + innerR * Math.cos(rad(startDeg));
  const y4 = cy + innerR * Math.sin(rad(startDeg));
  const largeArc = sweep > 180 ? 1 : 0;
  return [
    `M ${x1.toFixed(3)} ${y1.toFixed(3)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(3)} ${y2.toFixed(3)}`,
    `L ${x3.toFixed(3)} ${y3.toFixed(3)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4.toFixed(3)} ${y4.toFixed(3)}`,
    'Z',
  ].join(' ');
}

interface DonutSlice {
  key: string;
  name: string;
  value: number;
  color: string;
  gradStart: string;
  gradEnd: string;
  glow: string;
  pct: string;
  startDeg: number;
  endDeg: number;
  rawSweep: number;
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
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const gradPrefix = useId().replace(/:/g, '');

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

  const donutRaw = useMemo(
    () =>
      [
        {
          key: 'MOVING',
          name: 'Moving',
          value: counts.MOVING,
          color: '#0e7a3d',
          gradStart: '#22c55e',
          gradEnd: '#0a5c2e',
          glow: 'rgba(14, 122, 61, 0.32)',
        },
        {
          key: 'IDLE',
          name: 'Idle',
          value: counts.IDLE,
          color: '#f2790d',
          gradStart: '#fb923c',
          gradEnd: '#c25708',
          glow: 'rgba(242, 121, 13, 0.32)',
        },
        {
          key: 'PARKED',
          name: 'Parked',
          value: counts.PARKED,
          color: '#1976d2',
          gradStart: '#60a5fa',
          gradEnd: '#1558a0',
          glow: 'rgba(25, 118, 210, 0.30)',
        },
        {
          key: 'NO_DATA',
          name: 'No Data',
          value: counts.NO_DATA,
          color: '#dc2626',
          gradStart: '#f87171',
          gradEnd: '#b91c1c',
          glow: 'rgba(220, 38, 38, 0.30)',
        },
        {
          key: 'EXPIRED',
          name: 'Expired',
          value: counts.EXPIRED,
          color: '#64748b',
          gradStart: '#94a3b8',
          gradEnd: '#475569',
          glow: 'rgba(100, 116, 139, 0.28)',
        },
        {
          key: 'DISABLED',
          name: 'Disabled',
          value: counts.DISABLED,
          color: '#94a3b8',
          gradStart: '#cbd5e1',
          gradEnd: '#64748b',
          glow: 'rgba(148, 163, 184, 0.26)',
        },
      ].filter((d) => d.value > 0),
    [counts]
  );

  const donutSlices: DonutSlice[] = useMemo(() => {
    const total = donutRaw.reduce((sum, d) => sum + d.value, 0);
    if (total <= 0) return [];
    let cursor = 0;
    return donutRaw.map((d) => {
      const rawSweep = (d.value / total) * 360;
      const startDeg = cursor;
      const endDeg = cursor + rawSweep;
      cursor = endDeg;
      return {
        ...d,
        pct: pctDecimal(d.value, total),
        startDeg,
        endDeg,
        rawSweep,
      };
    });
  }, [donutRaw]);

  const activeFleetCount = counts.MOVING + counts.IDLE + counts.PARKED;
  const donutFocusKey =
    hoveredKey ?? (statusFilter !== 'ALL' ? statusFilter : null);
  const focusedSlice =
    donutFocusKey && donutFocusKey !== 'AIS140'
      ? donutSlices.find((s) => s.key === donutFocusKey) ?? null
      : null;
  const isAisFocused = donutFocusKey === 'AIS140';
  const aisRatio = counts.ALL > 0 ? Math.min(1, counts.AIS140 / counts.ALL) : 0;
  const aisRingRadius = 83;
  const aisRingCirc = 2 * Math.PI * aisRingRadius;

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

  const statusKpiCards = [
    {
      key: 'MOVING',
      label: 'Moving Now',
      sublabel: 'In transit',
      value: counts.MOVING,
      pctNum: counts.ALL > 0 ? (counts.MOVING / counts.ALL) * 100 : 0,
      pct: pctLabel(counts.MOVING, counts.ALL),
      icon: Activity,
      barColor: '#0e7a3d',
      cardClass:
        'border-emerald-200/80 bg-gradient-to-br from-emerald-50/85 via-white to-emerald-50/40 hover:border-emerald-400 dark:border-emerald-900/60 dark:from-emerald-950/35 dark:via-vt-card dark:to-emerald-950/15',
      ringClass: 'ring-2 ring-vt-green border-vt-green',
      hoverRingClass: 'shadow-md ring-1 ring-emerald-400/70',
      iconClass: 'bg-gradient-to-br from-emerald-500 to-emerald-700 text-white',
      numClass: 'text-vt-green',
      pillClass: 'text-emerald-700 bg-emerald-100/80 dark:bg-emerald-950/60 dark:text-emerald-300',
    },
    {
      key: 'IDLE',
      label: 'Idle / Engine ON',
      sublabel: 'Standing live',
      value: counts.IDLE,
      pctNum: counts.ALL > 0 ? (counts.IDLE / counts.ALL) * 100 : 0,
      pct: pctLabel(counts.IDLE, counts.ALL),
      icon: Clock,
      barColor: '#f2790d',
      cardClass:
        'border-amber-200/80 bg-gradient-to-br from-amber-50/80 via-white to-amber-50/30 hover:border-amber-400 dark:border-amber-900/60 dark:from-amber-950/30 dark:via-vt-card dark:to-amber-950/10',
      ringClass: 'ring-2 ring-vt-orange border-vt-orange',
      hoverRingClass: 'shadow-md ring-1 ring-amber-400/70',
      iconClass: 'bg-gradient-to-br from-amber-400 to-orange-600 text-white',
      numClass: 'text-vt-orange',
      pillClass: 'text-amber-700 bg-amber-100/80 dark:bg-amber-950/60 dark:text-amber-300',
    },
    {
      key: 'PARKED',
      label: 'Parked Safe',
      sublabel: 'Ignition OFF',
      value: counts.PARKED,
      pctNum: counts.ALL > 0 ? (counts.PARKED / counts.ALL) * 100 : 0,
      pct: pctLabel(counts.PARKED, counts.ALL),
      icon: ParkingSquare,
      barColor: '#1976d2',
      cardClass:
        'border-blue-200/80 bg-gradient-to-br from-blue-50/80 via-white to-blue-50/30 hover:border-blue-400 dark:border-blue-900/60 dark:from-blue-950/30 dark:via-vt-card dark:to-blue-950/10',
      ringClass: 'ring-2 ring-[#1976d2] border-[#1976d2]',
      hoverRingClass: 'shadow-md ring-1 ring-blue-400/70',
      iconClass: 'bg-gradient-to-br from-blue-500 to-blue-700 text-white',
      numClass: 'text-[#1976d2] dark:text-blue-400',
      pillClass: 'text-blue-700 bg-blue-100/80 dark:bg-blue-950/60 dark:text-blue-300',
    },
    {
      key: 'NO_DATA',
      label: 'Offline / No Data',
      sublabel: 'Check device',
      value: counts.NO_DATA,
      pctNum: counts.ALL > 0 ? (counts.NO_DATA / counts.ALL) * 100 : 0,
      pct: pctLabel(counts.NO_DATA, counts.ALL),
      icon: WifiOff,
      barColor: '#dc2626',
      cardClass:
        'border-red-200/80 bg-gradient-to-br from-red-50/80 via-white to-red-50/30 hover:border-red-400 dark:border-red-900/60 dark:from-red-950/30 dark:via-vt-card dark:to-red-950/10',
      ringClass: 'ring-2 ring-red-500 border-red-500',
      hoverRingClass: 'shadow-md ring-1 ring-red-400/70',
      iconClass: 'bg-gradient-to-br from-red-500 to-red-700 text-white',
      numClass: 'text-red-600 dark:text-red-400',
      pillClass: 'text-red-700 bg-red-100/80 dark:bg-red-950/60 dark:text-red-300',
    },
  ];

  const aisCard = {
    key: 'AIS140',
    label: 'AIS-140 / NavIC',
    sublabel: 'Compliance ready',
    value: counts.AIS140,
    pctNum: counts.ALL > 0 ? (counts.AIS140 / counts.ALL) * 100 : 0,
    pct: pctLabel(counts.AIS140, counts.ALL),
    icon: ShieldCheck,
    barColor: '#d9660a',
    cardClass:
      'border-orange-200/85 bg-gradient-to-br from-orange-50/85 via-white to-amber-50/40 hover:border-orange-400 dark:border-orange-900/60 dark:from-orange-950/35 dark:via-vt-card dark:to-amber-950/15',
    ringClass: 'ring-2 ring-vt-orange border-vt-orange',
    hoverRingClass: 'shadow-md ring-1 ring-orange-400/70',
    iconClass: 'bg-gradient-to-br from-orange-500 to-amber-700 text-white',
    numClass: 'text-[#b45309] dark:text-amber-300',
    pillClass: 'text-[#9a4600] bg-orange-100/90 dark:bg-orange-950/60 dark:text-orange-300',
  };

  const resetAllFilters = () => {
    setQuery('');
    setStatusFilter('ALL');
    setGroupFilter('ALL');
    setSortKey('DEFAULT');
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 pb-24 pt-4 sm:px-5 md:pb-8">
      {/* Executive Fleet Summary Card (Interactive Gradient SVG Donut + Linked Status & Compliance KPIs) */}
      {showDonut && mode === 'BUSINESS' && (
        <div className="vt-card relative overflow-hidden p-4 sm:p-5">
          {/* Subtle top ambient brand accent line */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-vt-green via-emerald-400/60 to-vt-orange" />

          <div className="grid grid-cols-1 items-center gap-5 lg:grid-cols-[240px_1fr]">
            {/* Left: Precision Interactive SVG Donut + Complete Status Legend */}
            <div className="flex flex-col items-center">
              <div className="relative flex h-[176px] w-[176px] items-center justify-center">
                <svg
                  viewBox="0 0 184 184"
                  className="h-full w-full select-none"
                  role="img"
                  aria-label={`Fleet status breakdown across ${counts.ALL} vehicles`}
                  onMouseLeave={() => setHoveredKey(null)}
                >
                  <defs>
                    {donutSlices.map((s) => (
                      <linearGradient
                        key={s.key}
                        id={`${gradPrefix}-${s.key}`}
                        x1="0%"
                        y1="0%"
                        x2="100%"
                        y2="100%"
                      >
                        <stop offset="0%" stopColor={s.gradStart} />
                        <stop offset="100%" stopColor={s.gradEnd} />
                      </linearGradient>
                    ))}
                    <linearGradient id={`${gradPrefix}-ais`} x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#fb923c" />
                      <stop offset="100%" stopColor="#d9660a" />
                    </linearGradient>
                  </defs>

                  {/* Soft recessed outer track ring */}
                  <circle
                    cx="92"
                    cy="92"
                    r="64"
                    fill="none"
                    className="stroke-slate-200/70 dark:stroke-slate-800/80"
                    strokeWidth="16"
                  />

                  {/* Subtle outer AIS-140 compliance progress halo (lights up on AIS-140 hover/filter) */}
                  {counts.ALL > 0 && (
                    <circle
                      cx="92"
                      cy="92"
                      r={aisRingRadius}
                      fill="none"
                      stroke={`url(#${gradPrefix}-ais)`}
                      strokeWidth={isAisFocused ? 4 : 2}
                      strokeLinecap="round"
                      strokeDasharray={`${(aisRingCirc * aisRatio).toFixed(2)} ${aisRingCirc.toFixed(2)}`}
                      transform="rotate(-90 92 92)"
                      style={{
                        opacity: isAisFocused ? 0.95 : 0.25,
                        transition: 'opacity 220ms ease, stroke-width 220ms ease, stroke-dasharray 380ms cubic-bezier(0.22, 1, 0.36, 1)',
                      }}
                    />
                  )}

                  {/* Status Slices */}
                  {donutSlices.length === 1 ? (
                    (() => {
                      const s = donutSlices[0];
                      const active = hoveredKey === s.key || statusFilter === s.key;
                      return (
                        <circle
                          cx="92"
                          cy="92"
                          r="64"
                          fill="none"
                          stroke={`url(#${gradPrefix}-${s.key})`}
                          strokeWidth={active ? 20 : 16}
                          className="cursor-pointer outline-none"
                          style={{
                            transition: 'stroke-width 200ms cubic-bezier(0.22, 1, 0.36, 1)',
                            filter: active ? `drop-shadow(0 2px 8px ${s.glow})` : undefined,
                          }}
                          role="button"
                          tabIndex={0}
                          aria-label={`${s.name}: ${s.value} (${s.pct})`}
                          onMouseEnter={() => setHoveredKey(s.key)}
                          onFocus={() => setHoveredKey(s.key)}
                          onBlur={() => setHoveredKey(null)}
                          onClick={() => setStatusFilter(statusFilter === s.key ? 'ALL' : s.key)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setStatusFilter(statusFilter === s.key ? 'ALL' : s.key);
                            }
                          }}
                        />
                      );
                    })()
                  ) : (
                    donutSlices.map((s) => {
                      const isActive = focusedSlice?.key === s.key;
                      const isDimmed = focusedSlice !== null && !isActive;
                      const gapDeg = Math.min(3.6, s.rawSweep * 0.32);
                      const innerR = 56;
                      const outerR = isActive ? 77 : 72;
                      const strokeW = Math.min(2, Math.max(0, (s.rawSweep - 3) * 0.25));
                      const d = describeDonutArc(
                        92,
                        92,
                        outerR,
                        innerR,
                        s.startDeg + gapDeg / 2,
                        s.endDeg - gapDeg / 2
                      );
                      return (
                        <path
                          key={s.key}
                          d={d}
                          fill={`url(#${gradPrefix}-${s.key})`}
                          stroke={strokeW > 0 ? `url(#${gradPrefix}-${s.key})` : 'none'}
                          strokeWidth={strokeW}
                          strokeLinejoin="round"
                          className="cursor-pointer outline-none"
                          style={{
                            opacity: isDimmed ? 0.32 : isAisFocused ? 0.55 : 1,
                            filter: isActive ? `drop-shadow(0 3px 9px ${s.glow})` : undefined,
                            transition: 'opacity 200ms ease, filter 200ms ease',
                          }}
                          role="button"
                          tabIndex={0}
                          aria-label={`${s.name}: ${s.value} (${s.pct})`}
                          onMouseEnter={() => setHoveredKey(s.key)}
                          onFocus={() => setHoveredKey(s.key)}
                          onBlur={() => setHoveredKey(null)}
                          onClick={() => setStatusFilter(statusFilter === s.key ? 'ALL' : s.key)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setStatusFilter(statusFilter === s.key ? 'ALL' : s.key);
                            }
                          }}
                        />
                      );
                    })
                  )}
                </svg>

                {/* Elevated Inner Center Hub */}
                <div className="pointer-events-none absolute inset-[38px] flex flex-col items-center justify-center rounded-full border border-vt-line bg-vt-card shadow-[inset_0_2px_10px_rgba(16,32,26,0.05)] transition-all duration-200">
                  {focusedSlice ? (
                    <>
                      <span
                        className="inline-flex items-center gap-1 text-[9px] font-extrabold uppercase tracking-wider"
                        style={{ color: focusedSlice.color }}
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: focusedSlice.color }}
                        />
                        {focusedSlice.name}
                      </span>
                      <span
                        className="mt-0.5 font-display text-[28px] font-extrabold leading-none tabular-nums"
                        style={{ color: focusedSlice.color }}
                      >
                        {focusedSlice.value}
                      </span>
                      <span className="mt-1.5 rounded-full border border-vt-line bg-vt-surface2 px-2 py-0.5 text-[9.5px] font-extrabold tabular-nums text-vt-muted">
                        {focusedSlice.pct}
                      </span>
                    </>
                  ) : isAisFocused ? (
                    <>
                      <span className="inline-flex items-center gap-1 text-[9px] font-extrabold uppercase tracking-wider text-[#d9660a]">
                        <ShieldCheck className="h-2.5 w-2.5" /> AIS-140
                      </span>
                      <span className="mt-0.5 font-display text-[28px] font-extrabold leading-none tabular-nums text-[#b45309] dark:text-amber-300">
                        {counts.AIS140}
                      </span>
                      <span className="mt-1.5 rounded-full border border-orange-200/80 bg-orange-50 px-2 py-0.5 text-[9.5px] font-extrabold tabular-nums text-[#9a4600] dark:border-orange-800/60 dark:bg-orange-950/40 dark:text-orange-300">
                        {pctDecimal(counts.AIS140, counts.ALL)}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1 text-[9px] font-extrabold uppercase tracking-[0.14em] text-vt-muted">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            counts.MOVING > 0 ? 'animate-pulse bg-vt-green' : 'bg-slate-400'
                          }`}
                        />
                        Fleet
                      </span>
                      <span className="mt-0.5 font-display text-[30px] font-extrabold leading-none tabular-nums text-vt-ink">
                        {counts.ALL}
                      </span>
                      <span className="mt-1 rounded-full bg-vt-greenSoft px-2 py-0.5 text-[9.5px] font-bold text-vt-green">
                        {counts.ALL === 0
                          ? 'Empty'
                          : `${pctLabel(activeFleetCount, counts.ALL)} Active`}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Compact Clickable Slice Legend — ensures zero unexplained slices (e.g. Expired/Disabled) */}
              {donutSlices.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center justify-center gap-0.5">
                  {donutSlices.map((s) => {
                    const active = statusFilter === s.key || hoveredKey === s.key;
                    return (
                      <button
                        key={s.key}
                        type="button"
                        onMouseEnter={() => setHoveredKey(s.key)}
                        onMouseLeave={() => setHoveredKey(null)}
                        onClick={() => setStatusFilter(statusFilter === s.key ? 'ALL' : s.key)}
                        className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-bold transition ${
                          active
                            ? 'border-slate-300 bg-vt-surface2 text-vt-ink shadow-sm dark:border-slate-600'
                            : 'border-transparent text-vt-muted hover:border-vt-line hover:bg-vt-surface2 hover:text-vt-ink'
                        }`}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: s.color }}
                        />
                        <span>{s.name}</span>
                        <span className="font-display font-extrabold tabular-nums text-vt-ink">
                          {s.value}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right: 4 Mutually Exclusive Status Cards + Separated AIS-140 Compliance Card */}
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-stretch lg:gap-4">
              <div className="grid flex-1 grid-cols-2 gap-2.5 sm:grid-cols-4">
                {statusKpiCards.map((k) => {
                  const Icon = k.icon;
                  const active = statusFilter === k.key;
                  const hovered = hoveredKey === k.key;
                  const isZero = k.value === 0;
                  return (
                    <button
                      key={k.key}
                      type="button"
                      aria-pressed={active}
                      onMouseEnter={() => setHoveredKey(k.key)}
                      onMouseLeave={() => setHoveredKey(null)}
                      onFocus={() => setHoveredKey(k.key)}
                      onBlur={() => setHoveredKey(null)}
                      onClick={() => setStatusFilter(active ? 'ALL' : k.key)}
                      className={`group flex flex-col justify-between rounded-2xl border p-3.5 text-left transition duration-200 hover:-translate-y-0.5 hover:shadow-md ${
                        isZero && !active && !hovered
                          ? 'border-vt-line bg-vt-surface2 opacity-85 hover:opacity-100'
                          : k.cardClass
                      } ${active ? k.ringClass : hovered ? k.hoverRingClass : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex h-8 w-8 items-center justify-center rounded-xl shadow-sm transition group-hover:scale-105 ${
                            isZero && !active ? 'bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-400' : k.iconClass
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold tabular-nums ${
                            isZero && !active
                              ? 'bg-slate-200/70 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                              : k.pillClass
                          }`}
                        >
                          {k.pct}
                        </span>
                      </div>

                      <div className="mt-3.5">
                        <div
                          className={`font-display text-[26px] font-extrabold leading-none tabular-nums ${
                            isZero && !active ? 'text-slate-400 dark:text-slate-500' : k.numClass
                          }`}
                        >
                          {k.value}
                        </div>
                        <div className="mt-1.5 text-[11.5px] font-bold text-vt-ink">{k.label}</div>
                        <div className="text-[10.5px] font-semibold text-vt-muted">{k.sublabel}</div>
                      </div>

                      {/* Exact-share micro progress bar */}
                      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.max(isZero ? 0 : 4, Math.min(100, k.pctNum))}%`,
                            backgroundColor: k.barColor,
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Visually separated Compliance Metric so percentages are never confused with status sum */}
              <div className="flex flex-col lg:w-[196px] lg:border-l lg:border-dashed lg:border-vt-line lg:pl-4">
                {(() => {
                  const Icon = aisCard.icon;
                  const active = statusFilter === aisCard.key;
                  const hovered = hoveredKey === aisCard.key;
                  return (
                    <button
                      type="button"
                      aria-pressed={active}
                      onMouseEnter={() => setHoveredKey(aisCard.key)}
                      onMouseLeave={() => setHoveredKey(null)}
                      onFocus={() => setHoveredKey(aisCard.key)}
                      onBlur={() => setHoveredKey(null)}
                      onClick={() => setStatusFilter(active ? 'ALL' : aisCard.key)}
                      className={`group flex h-full flex-col justify-between rounded-2xl border p-3.5 text-left transition duration-200 hover:-translate-y-0.5 hover:shadow-md ${aisCard.cardClass} ${
                        active ? aisCard.ringClass : hovered ? aisCard.hoverRingClass : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`inline-flex h-8 w-8 items-center justify-center rounded-xl shadow-sm transition group-hover:scale-105 ${aisCard.iconClass}`}>
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold tabular-nums ${aisCard.pillClass}`}>
                          {aisCard.pct}
                        </span>
                      </div>

                      <div className="mt-3.5">
                        <div className="flex items-baseline gap-1.5">
                          <span className={`font-display text-[26px] font-extrabold leading-none tabular-nums ${aisCard.numClass}`}>
                            {aisCard.value}
                          </span>
                          <span className="text-[11px] font-bold text-vt-muted">/ {counts.ALL}</span>
                        </div>
                        <div className="mt-1.5 text-[11.5px] font-bold text-vt-ink">{aisCard.label}</div>
                        <div className="text-[10.5px] font-semibold text-vt-muted">{aisCard.sublabel}</div>
                      </div>

                      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-orange-950/[0.08] dark:bg-white/[0.08]">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.max(aisCard.value === 0 ? 0 : 4, Math.min(100, aisCard.pctNum))}%`,
                            backgroundColor: aisCard.barColor,
                          }}
                        />
                      </div>
                    </button>
                  );
                })()}
              </div>
            </div>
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
