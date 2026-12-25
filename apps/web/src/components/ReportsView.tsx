'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Download,
  FileBarChart2,
  FileCheck2,
  Fuel,
  Printer,
  RefreshCw,
  Route,
  Search,
  ShieldAlert,
  Trash2,
  Video,
  Waypoints,
  Wrench,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ReportCatalogGroup, ScheduledReport, Vehicle } from '@/lib/types';
import { apiFetch, getApiUrl, getAuthToken } from '@/lib/api';
import { exportTextFile } from '@/lib/nativeBridge';

interface ReportsViewProps {
  reportCatalog: ReportCatalogGroup[];
  vehicles: Vehicle[];
  scheduledReports: ScheduledReport[];
  initialReportKey?: string | null;
  onConsumeInitialReport?: () => void;
  onCreateSchedule: (payload: Record<string, unknown>) => Promise<void>;
  onToggleSchedule?: (id: string, enabled: boolean) => Promise<void>;
  onDeleteSchedule?: (id: string) => Promise<void>;
}

const CATEGORY_STYLE: Record<string, { icon: React.ComponentType<{ className?: string }>; bg: string; color: string }> = {
  'Travel & Trip': { icon: Route, bg: 'bg-emerald-500/15', color: 'text-emerald-700 dark:text-emerald-300' },
  'Events & Behavior': { icon: ShieldAlert, bg: 'bg-red-500/15', color: 'text-red-700 dark:text-red-300' },
  'Fuel & Sensor': { icon: Fuel, bg: 'bg-amber-500/15', color: 'text-amber-700 dark:text-amber-300' },
  'Geofence & POI': { icon: Waypoints, bg: 'bg-teal-500/15', color: 'text-teal-700 dark:text-teal-300' },
  'Dashcam & AI': { icon: Video, bg: 'bg-purple-500/15', color: 'text-purple-700 dark:text-purple-300' },
  'Operations & Service': { icon: Wrench, bg: 'bg-orange-500/15', color: 'text-orange-700 dark:text-orange-300' },
  'Compliance & Admin': { icon: FileCheck2, bg: 'bg-blue-500/15', color: 'text-blue-700 dark:text-blue-300' },
};

function localIstDateStr(daysAgo = 0): string {
  const dt = new Date(Date.now() - daysAgo * 86400_000);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(dt);
  const g = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  return `${g('year')}-${g('month')}-${g('day')}`;
}

export default function ReportsView({
  reportCatalog,
  vehicles,
  scheduledReports,
  initialReportKey,
  onConsumeInitialReport,
  onCreateSchedule,
  onToggleSchedule,
  onDeleteSchedule,
}: ReportsViewProps) {
  const [selectedKey, setSelectedKey] = useState('daywise_distance');
  const [catQuery, setCatQuery] = useState('');
  const [phaseFilter, setPhaseFilter] = useState<'ALL' | 'P1' | 'P2' | 'P3'>('ALL');
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    reportCatalog.forEach((g, idx) => {
      map[g.group] = idx < 3; // keep top 3 open by default; clean & fast on desktop and mobile
    });
    return map;
  });
  const [selectedVehicle, setSelectedVehicle] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [tableQuery, setTableQuery] = useState('');
  const [viewMode, setViewMode] = useState<'OVERVIEW' | 'SCHEDULED'>('OVERVIEW');

  const [reportData, setReportData] = useState<{ columns: string[]; rows: (string | number)[][] }>({ columns: [], rows: [] });
  const [loading, setLoading] = useState(false);
  const [reportError, setReportError] = useState('');
  const [exportError, setExportError] = useState('');

  const [schedTitle, setSchedTitle] = useState('');
  const [schedFreq, setSchedFreq] = useState<'DAILY' | 'WEEKLY' | 'MONTHLY'>('DAILY');
  const [schedTime, setSchedTime] = useState('08:00');
  const [schedFormat, setSchedFormat] = useState<'PDF' | 'EXCEL' | 'CSV'>('PDF');
  const [schedEmailCh, setSchedEmailCh] = useState(true);
  const [schedWaCh, setSchedWaCh] = useState(false);
  const [schedRecipients, setSchedRecipients] = useState('ops@vandetrack.com');
  const [schedSaving, setSchedSaving] = useState(false);
  const [schedError, setSchedError] = useState('');

  const [phase3, setPhase3] = useState<{
    ev: { count: number; avgSocPct: number; chargingCount: number };
    coldChain: { count: number; breachCount: number };
    fuel: { consumedL: number; fillL: number; theftDropL: number };
    cost: { operatingCostInr: number; costPerKmInr: number };
  } | null>(null);
  const [phase3Error, setPhase3Error] = useState('');

  useEffect(() => {
    if (!initialReportKey) return;
    setSelectedKey(initialReportKey);
    setViewMode('OVERVIEW');
    setTableQuery('');
    const parentGrp = reportCatalog.find((g) => g.items.some((i) => i.key === initialReportKey));
    if (parentGrp) {
      setOpenGroups((prev) => ({ ...prev, [parentGrp.group]: true }));
    }
    onConsumeInitialReport?.();
  }, [initialReportKey, reportCatalog, onConsumeInitialReport]);

  const filteredCatalog = useMemo(() => {
    const q = catQuery.trim().toLowerCase();
    return reportCatalog
      .map((grp) => ({
        ...grp,
        items: grp.items.filter((it) => {
          const matchPhase = phaseFilter === 'ALL' || it.phase === phaseFilter;
          const matchQ =
            !q ||
            it.label.toLowerCase().includes(q) ||
            it.description.toLowerCase().includes(q) ||
            it.key.toLowerCase().includes(q) ||
            grp.group.toLowerCase().includes(q);
          return matchPhase && matchQ;
        }),
      }))
      .filter((grp) => grp.items.length > 0);
  }, [reportCatalog, catQuery, phaseFilter]);

  const allVisibleExpanded =
    filteredCatalog.length > 0 && filteredCatalog.every((g) => openGroups[g.group] ?? false);

  const selectedMeta = useMemo(() => {
    for (const grp of reportCatalog) {
      const found = grp.items.find((i) => i.key === selectedKey);
      if (found) return { ...found, group: grp.group };
    }
    return null;
  }, [reportCatalog, selectedKey]);

  const dateRangeInvalid = Boolean(fromDate && toDate && fromDate > toDate);

  const loadPhase3 = useCallback(() => {
    setPhase3Error('');
    apiFetch<NonNullable<typeof phase3>>('/api/analytics/phase3')
      .then(setPhase3)
      .catch((err) => setPhase3Error(err instanceof Error ? err.message : 'Unable to load fleet analytics.'));
  }, []);

  useEffect(() => {
    loadPhase3();
  }, [loadPhase3]);

  const loadReport = useCallback(() => {
    if (dateRangeInvalid) {
      setReportError('From date cannot be later than To date.');
      setReportData({ columns: [], rows: [] });
      return () => {};
    }
    let active = true;
    setLoading(true);
    setReportError('');
    const qs = new URLSearchParams({ vehicleId: selectedVehicle });
    if (fromDate) qs.set('from', fromDate);
    if (toDate) qs.set('to', toDate);
    apiFetch<{ columns: string[]; rows: (string | number)[][] }>(
      `/api/reports/${selectedKey}?${qs.toString()}`
    )
      .then((res) => {
        if (active) setReportData(res);
      })
      .catch((err) => {
        if (active) {
          setReportData({ columns: [], rows: [] });
          setReportError(err instanceof Error ? err.message : 'Failed to load report from server.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedKey, selectedVehicle, fromDate, toDate, dateRangeInvalid]);

  useEffect(() => loadReport(), [loadReport]);

  const handleExportCsv = async () => {
    setExportError('');
    if (dateRangeInvalid) {
      setExportError('Fix date range before exporting.');
      return;
    }
    try {
      const qs = new URLSearchParams({ vehicleId: selectedVehicle, format: 'csv' });
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);
      const token = getAuthToken();
      const res = await fetch(`${getApiUrl()}/api/reports/${selectedKey}?${qs.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!res.ok) throw new Error(`Export failed (HTTP ${res.status})`);
      const csv = await res.text();
      if (csv) {
        await exportTextFile(`vandetrack-${selectedKey}.csv`, csv);
        return;
      }
      throw new Error('Empty CSV returned');
    } catch (err) {
      // Export filtered client rows only if server returned non-empty rows previously
      if (reportData.columns.length === 0) {
        setExportError(err instanceof Error ? err.message : 'CSV export failed.');
        return;
      }
      const sanitize = (raw: string | number) => {
        const s = String(raw ?? '');
        if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) return `'${s}`;
        return s;
      };
      const esc = (v: string | number) => `"${sanitize(v).replace(/"/g, '""')}"`;
      const localCsv = [reportData.columns.map(esc).join(','), ...filteredRows.map((r) => r.map(esc).join(','))].join('\n');
      await exportTextFile(`vandetrack-${selectedKey}.csv`, localCsv);
    }
  };

  // Scope KPI tiles & bar chart to the selected vehicle filter!
  const scopedVehicles = useMemo(
    () => (selectedVehicle === 'ALL' ? vehicles : vehicles.filter((v) => v.id === selectedVehicle)),
    [vehicles, selectedVehicle]
  );

  const totalKm = scopedVehicles.reduce((s, v) => s + v.todayKm, 0);
  const totalMovingHrs = scopedVehicles.reduce((s, v) => s + v.todayMovingMin, 0) / 60;
  const totalIdleHrs = scopedVehicles.reduce((s, v) => s + v.todayIdleMin, 0) / 60;
  const totalParkedHrs = scopedVehicles.reduce((s, v) => s + v.todayParkedMin, 0) / 60;
  const overspeedCount = scopedVehicles.filter((v) => v.overspeedKm > 0).length;
  const acActive = scopedVehicles.filter((v) => v.telemetry.acOn).length;

  const chartData = scopedVehicles.slice(0, 12).map((v) => ({
    name: v.regNumber.replace(/\s+/g, '').slice(-6),
    km: Number(v.todayKm.toFixed(1)),
    maxSpd: Math.round(v.maxSpeedKmph),
  }));

  const kpiTiles = [
    { label: 'KM Report', value: `${totalKm.toFixed(1)} km` },
    { label: 'Moving Hours', value: `${totalMovingHrs.toFixed(1)} h` },
    { label: 'Idle Hours', value: `${totalIdleHrs.toFixed(1)} h` },
    { label: 'Parked Hours', value: `${totalParkedHrs.toFixed(1)} h` },
    { label: 'Engine ON Now', value: `${scopedVehicles.filter((v) => v.telemetry.ignition).length}` },
    { label: 'Overspeed Vehicles', value: `${overspeedCount}` },
    { label: 'AC Active', value: `${acActive}` },
    { label: 'AIS-140 Ready', value: `${scopedVehicles.filter((v) => v.isAis140).length}` },
    { label: selectedVehicle === 'ALL' ? 'Total Fleet' : 'Selected Units', value: `${scopedVehicles.length}` },
  ];

  const filteredRows = useMemo(() => {
    const q = tableQuery.trim().toLowerCase();
    if (!q) return reportData.rows;
    return reportData.rows.filter((row) => row.some((cell) => String(cell ?? '').toLowerCase().includes(q)));
  }, [reportData.rows, tableQuery]);

  const applyDatePreset = (preset: 'TODAY' | 'YESTERDAY' | 'LAST7' | 'CLEAR') => {
    if (preset === 'TODAY') {
      const t = localIstDateStr(0);
      setFromDate(t);
      setToDate(t);
    } else if (preset === 'YESTERDAY') {
      const y = localIstDateStr(1);
      setFromDate(y);
      setToDate(y);
    } else if (preset === 'LAST7') {
      setFromDate(localIstDateStr(6));
      setToDate(localIstDateStr(0));
    } else {
      setFromDate('');
      setToDate('');
    }
  };

  return (
    <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-4 px-3 pb-24 pt-4 sm:px-5 md:pb-10 lg:grid-cols-[360px_1fr]">
      {/* Left Pane — Special Reports Categories Accordion */}
      <aside className="vt-card overflow-hidden self-start">
        <div className="flex items-center justify-between gap-2 bg-vt-green px-4 py-3 text-white">
          <div className="flex items-center gap-2">
            <FileBarChart2 className="h-5 w-5" />
            <div>
              <h2 className="font-display text-sm font-bold">Report Categories</h2>
              <p className="text-[11px] opacity-85">
                {filteredCatalog.reduce((s, g) => s + g.items.length, 0)} of{' '}
                {reportCatalog.reduce((s, g) => s + g.items.length, 0)} reports · {reportCatalog.length} groups
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              const next: Record<string, boolean> = { ...openGroups };
              for (const g of filteredCatalog) next[g.group] = !allVisibleExpanded;
              setOpenGroups(next);
            }}
            className="rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-bold hover:bg-white/25"
          >
            {allVisibleExpanded ? 'Collapse' : 'Expand'}
          </button>
        </div>

        {/* Category Search + Phase Chips */}
        <div className="space-y-2 border-b border-vt-line bg-vt-surface2/60 p-2.5">
          <div className="vt-pill-input flex items-center gap-1.5 bg-vt-card px-3 py-1.5">
            <Search className="h-3.5 w-3.5 text-vt-muted" />
            <input
              id="vt-rep-cat-search"
              aria-label="Search report categories"
              value={catQuery}
              onChange={(e) => setCatQuery(e.target.value)}
              placeholder="Search category or report..."
              className="w-full bg-transparent text-xs text-vt-ink focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap gap-1">
            {([
              ['ALL', 'All'],
              ['P1', 'P1 Core'],
              ['P2', 'P2 Fleet'],
              ['P3', 'P3 EV/AI'],
            ] as const).map(([code, label]) => (
              <button
                key={code}
                type="button"
                onClick={() => setPhaseFilter(code)}
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold transition ${
                  phaseFilter === code
                    ? 'bg-vt-green text-white'
                    : 'border border-vt-line bg-vt-card text-vt-muted hover:text-vt-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Collapsible Accordion Groups */}
        <div className="max-h-[62vh] divide-y divide-vt-line overflow-y-auto p-1.5">
          {filteredCatalog.length === 0 ? (
            <div className="p-6 text-center text-xs text-vt-muted">
              No reports match &ldquo;{catQuery}&rdquo;.
            </div>
          ) : (
            filteredCatalog.map((grp) => {
              const style = CATEGORY_STYLE[grp.group] || {
                icon: FileBarChart2,
                bg: 'bg-vt-orangeSoft',
                color: 'text-vt-orange',
              };
              const Icon = style.icon;
              const isOpen = Boolean(catQuery.trim() || phaseFilter !== 'ALL' || openGroups[grp.group]);
              const containsActive = grp.items.some((i) => i.key === selectedKey);
              return (
                <div key={grp.group} className="py-1">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenGroups((prev) => ({ ...prev, [grp.group]: !isOpen }))}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-2 py-2 text-left transition hover:bg-vt-surface2 ${
                      containsActive ? 'bg-vt-greenSoft/40' : ''
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${style.bg} ${style.color}`}>
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <span className="truncate text-[11px] font-extrabold uppercase tracking-wide text-vt-ink">
                        {grp.group}
                      </span>
                      <span className="rounded-full border border-vt-line bg-vt-surface2 px-1.5 py-0.5 text-[9px] font-bold text-vt-muted">
                        {grp.items.length}
                      </span>
                    </div>
                    {isOpen ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-vt-muted" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-vt-muted" />
                    )}
                  </button>

                  {isOpen && (
                    <div className="mt-0.5 space-y-0.5 pl-2">
                      {grp.items.map((it) => {
                        const active = selectedKey === it.key;
                        return (
                          <button
                            key={it.key}
                            type="button"
                            onClick={() => {
                              setSelectedKey(it.key);
                              setTableQuery('');
                              setViewMode('OVERVIEW');
                            }}
                            className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left transition ${
                              active ? 'bg-vt-greenSoft text-vt-green' : 'text-vt-ink hover:bg-vt-surface2'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-xs font-bold">
                                <span className="truncate">{it.label}</span>
                                <span
                                  className={`shrink-0 rounded border px-1 py-0.5 text-[9px] font-bold ${
                                    it.phase === 'P3'
                                      ? 'border-purple-300/60 bg-purple-50 text-purple-700 dark:bg-purple-950/30 dark:text-purple-300'
                                      : it.phase === 'P2'
                                      ? 'border-orange-300/60 bg-orange-50 text-orange-700 dark:bg-orange-950/30 dark:text-orange-300'
                                      : 'border-vt-line bg-vt-surface2 text-vt-muted'
                                  }`}
                                >
                                  {it.phase}
                                </span>
                              </div>
                              <p className="truncate text-[10px] text-vt-muted">{it.description}</p>
                            </div>
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Pane — Controls + KPIs + Chart + Table */}
      <section className="space-y-4">
        <div className="vt-card space-y-2.5 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                id="vt-rep-vehicle"
                aria-label="Filter by vehicle"
                value={selectedVehicle}
                onChange={(e) => setSelectedVehicle(e.target.value)}
                className="vt-pill-input px-3.5 py-2 text-xs font-bold text-vt-ink"
              >
                <option value="ALL">All Vehicles ({vehicles.length})</option>
                {vehicles.map((v) => <option key={v.id} value={v.id}>{v.regNumber}</option>)}
              </select>
              <input
                id="vt-rep-from"
                type="date"
                aria-label="From date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="vt-pill-input px-3 py-1.5 text-xs text-vt-ink"
              />
              <input
                id="vt-rep-to"
                type="date"
                aria-label="To date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="vt-pill-input px-3 py-1.5 text-xs text-vt-ink"
              />
              <div className="flex rounded-full border border-vt-line bg-vt-surface2 p-0.5">
                {(['OVERVIEW', 'SCHEDULED'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setViewMode(m)}
                    className={`rounded-full px-3 py-1 text-[11px] font-bold ${
                      viewMode === m ? 'bg-vt-green text-white' : 'text-vt-muted'
                    }`}
                  >
                    {m === 'OVERVIEW' ? 'Overview' : 'Auto-Schedule'}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  loadReport();
                  loadPhase3();
                }}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink"
                title="Refresh report"
                aria-label="Refresh report"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => void handleExportCsv()}
                className="inline-flex items-center gap-1 rounded-full bg-vt-green px-3 py-1.5 text-xs font-bold text-white hover:bg-vt-green2"
              >
                <Download className="h-3.5 w-3.5" /> CSV / Excel
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1 rounded-full border border-vt-line bg-vt-surface2 px-3 py-1.5 text-xs font-bold text-vt-ink hover:border-vt-green"
              >
                <Printer className="h-3.5 w-3.5" /> PDF
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="font-bold text-vt-muted">Quick range (IST):</span>
            {(
              [
                ['TODAY', 'Today'],
                ['YESTERDAY', 'Yesterday'],
                ['LAST7', 'Last 7 Days'],
                ['CLEAR', 'All Dates'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => applyDatePreset(id)}
                className="rounded-full border border-vt-line bg-vt-surface2 px-2.5 py-0.5 font-semibold text-vt-ink hover:border-vt-green"
              >
                {label}
              </button>
            ))}
          </div>

          {(reportError || exportError) && (
            <div className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:bg-red-950/30 dark:text-red-300">
              {reportError || exportError}
            </div>
          )}
        </div>

        {viewMode === 'OVERVIEW' ? (
          <>
            {/* 3×3 Floating KPI Grid (scoped to selected vehicle!) */}
            <div className="grid grid-cols-3 gap-2.5">
              {kpiTiles.map((k) => (
                <div key={k.label} className="vt-kpi-tile p-3 text-center">
                  <div className="font-display text-sm font-extrabold text-[#1976d2] dark:text-blue-400 sm:text-base">
                    {k.value}
                  </div>
                  <div className="text-[10px] font-semibold text-vt-muted">{k.label}</div>
                </div>
              ))}
            </div>

            {/* Phase 3: EV / BMS, Cold-Chain, Fuel & Cost-per-KM Strip */}
            {phase3Error ? (
              <div className="rounded-xl border border-vt-orange/30 bg-vt-orangeSoft px-3 py-2 text-xs font-semibold text-[#9a4600]">
                Fleet analytics unavailable: {phase3Error}
              </div>
            ) : (
              phase3 && (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="vt-card p-3">
                    <div className="text-[10px] font-bold uppercase text-vt-muted">EV / BMS Fleet</div>
                    <div className="font-display text-sm font-extrabold text-vt-green">{phase3.ev.avgSocPct}% Avg SOC</div>
                    <div className="text-[10px] text-vt-muted">{phase3.ev.count} EVs · {phase3.ev.chargingCount} charging</div>
                  </div>
                  <div className="vt-card p-3">
                    <div className="text-[10px] font-bold uppercase text-vt-muted">Cold-Chain Reefer</div>
                    <div className={`font-display text-sm font-extrabold ${phase3.coldChain.breachCount > 0 ? 'text-red-600' : 'text-[#0284c7]'}`}>
                      {phase3.coldChain.breachCount} Breaches
                    </div>
                    <div className="text-[10px] text-vt-muted">{phase3.coldChain.count} temp-monitored</div>
                  </div>
                  <div className="vt-card p-3">
                    <div className="text-[10px] font-bold uppercase text-vt-muted">Fuel Balance</div>
                    <div className="font-display text-sm font-extrabold text-vt-orange">{phase3.fuel.consumedL} L used</div>
                    <div className="text-[10px] text-vt-muted">Fill {phase3.fuel.fillL} L · Drop {phase3.fuel.theftDropL} L</div>
                  </div>
                  <div className="vt-card p-3">
                    <div className="text-[10px] font-bold uppercase text-vt-muted">Operating Cost</div>
                    <div className="font-display text-sm font-extrabold text-[#1976d2] dark:text-blue-400">₹{phase3.cost.costPerKmInr}/km</div>
                    <div className="text-[10px] text-vt-muted">Total ₹{phase3.cost.operatingCostInr.toLocaleString('en-IN')}</div>
                  </div>
                </div>
              )
            )}

            {/* Interactive Recharts Speed & Distance Chart (scoped!) */}
            <div className="vt-card p-4">
              <div className="mb-2 text-xs font-bold text-vt-ink">
                Today Distance (km) &amp; Max Speed (km/h) — {selectedVehicle === 'ALL' ? 'Fleet' : scopedVehicles[0]?.regNumber}
              </div>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="km" name="Distance (km)" fill="#0e7a3d" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="maxSpd" name="Max Speed (km/h)" fill="#f2790d" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Active Report Title + Table Search + Data Table */}
            <div className="vt-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-vt-line bg-vt-surface2/60 px-3.5 py-2.5">
                <div>
                  <h3 className="font-display text-sm font-bold text-vt-ink">
                    {selectedMeta?.label || selectedKey}
                    <span className="ml-2 rounded-full border border-vt-line bg-vt-card px-2 py-0.5 text-[10px] font-bold text-vt-muted">
                      {filteredRows.length} rows
                    </span>
                  </h3>
                  {selectedMeta?.description && (
                    <p className="text-[11px] text-vt-muted">{selectedMeta.description}</p>
                  )}
                </div>
                <div className="vt-pill-input flex items-center gap-1.5 px-3 py-1">
                  <Search className="h-3.5 w-3.5 text-vt-muted" />
                  <input
                    id="vt-rep-search"
                    aria-label="Filter report rows"
                    value={tableQuery}
                    onChange={(e) => setTableQuery(e.target.value)}
                    placeholder="Filter table..."
                    className="w-36 bg-transparent text-xs text-vt-ink focus:outline-none sm:w-44"
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                {loading ? (
                  <div className="p-8 text-center text-xs text-vt-muted">Generating report...</div>
                ) : (
                  <table className="w-full min-w-[640px] text-left text-xs">
                    <thead className="border-b border-vt-line bg-vt-surface2 text-[11px] font-bold uppercase text-vt-muted">
                      <tr>
                        {reportData.columns.map((c) => (
                          <th key={c} className="whitespace-nowrap px-2.5 py-2.5">{c}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-vt-line">
                      {filteredRows.map((row, idx) => (
                        <tr key={idx} className="hover:bg-vt-surface2">
                          {row.map((cell, ci) => (
                            <td key={ci} className="whitespace-nowrap px-2.5 py-2 font-medium text-vt-ink">
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                      {filteredRows.length === 0 && (
                        <tr>
                          <td colSpan={Math.max(1, reportData.columns.length)} className="p-6 text-center text-vt-muted">
                            {reportError || 'No rows match the selected filters.'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setSchedError('');
                if (!schedRecipients.trim()) {
                  setSchedError('Recipient email or phone is required.');
                  return;
                }
                if (!schedEmailCh && !schedWaCh) {
                  setSchedError('Select at least one delivery channel.');
                  return;
                }
                setSchedSaving(true);
                try {
                  await onCreateSchedule({
                    reportKey: selectedKey,
                    title: schedTitle.trim() || `Auto ${selectedMeta?.label || selectedKey}`,
                    frequency: schedFreq,
                    sendTime: schedTime,
                    format: schedFormat,
                    channels: { email: schedEmailCh, whatsapp: schedWaCh },
                    recipients: schedRecipients.trim(),
                  });
                  setSchedTitle('');
                } catch (err) {
                  setSchedError(err instanceof Error ? err.message : 'Failed to save schedule.');
                } finally {
                  setSchedSaving(false);
                }
              }}
              className="vt-card space-y-3 p-4"
            >
              <h3 className="flex items-center gap-1.5 font-display text-sm font-bold text-vt-ink">
                <CalendarClock className="h-4 w-4 text-vt-orange" /> Schedule Auto-Report ({selectedMeta?.label || selectedKey})
              </h3>
              <input
                aria-label="Schedule title"
                value={schedTitle}
                onChange={(e) => setSchedTitle(e.target.value)}
                placeholder="Digest Title (e.g., Morning PDF Summary)"
                className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
              />
              <div className="grid grid-cols-3 gap-2">
                <select aria-label="Frequency" value={schedFreq} onChange={(e) => setSchedFreq(e.target.value as 'DAILY' | 'WEEKLY' | 'MONTHLY')} className="vt-pill-input px-2.5 py-2 text-xs text-vt-ink">
                  <option value="DAILY">Daily</option>
                  <option value="WEEKLY">Weekly (Mon)</option>
                  <option value="MONTHLY">Monthly (1st)</option>
                </select>
                <input aria-label="Send time IST" type="time" value={schedTime} onChange={(e) => setSchedTime(e.target.value)} className="vt-pill-input px-2.5 py-2 text-xs text-vt-ink" />
                <select aria-label="Format" value={schedFormat} onChange={(e) => setSchedFormat(e.target.value as 'PDF' | 'EXCEL' | 'CSV')} className="vt-pill-input px-2.5 py-2 text-xs text-vt-ink">
                  <option value="PDF">PDF</option>
                  <option value="EXCEL">Excel</option>
                  <option value="CSV">CSV</option>
                </select>
              </div>
              <div className="flex gap-3 text-xs font-bold text-vt-ink">
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={schedEmailCh} onChange={(e) => setSchedEmailCh(e.target.checked)} className="accent-[#0e7a3d]" />
                  Email
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={schedWaCh} onChange={(e) => setSchedWaCh(e.target.checked)} className="accent-[#0e7a3d]" />
                  WhatsApp
                </label>
              </div>
              <input
                aria-label="Recipient email or WhatsApp"
                required
                value={schedRecipients}
                onChange={(e) => setSchedRecipients(e.target.value)}
                placeholder="Email or WhatsApp number"
                className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
              />
              {schedError && <p className="text-xs font-semibold text-red-600">{schedError}</p>}
              <button type="submit" disabled={schedSaving} className="w-full rounded-full bg-vt-green py-2.5 text-xs font-bold text-white disabled:opacity-60">
                {schedSaving ? 'Saving...' : 'Save Schedule'}
              </button>
            </form>

            <div className="space-y-2.5">
              {scheduledReports.length === 0 ? (
                <div className="vt-card p-6 text-center text-xs text-vt-muted">No scheduled reports yet.</div>
              ) : (
                scheduledReports.map((s) => (
                  <div key={s.id} className={`vt-card p-3.5 transition ${s.enabled ? '' : 'opacity-60'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-vt-ink">{s.title}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-full bg-vt-greenSoft px-2 py-0.5 text-[10px] font-bold text-vt-green">
                          {s.frequency} · {s.sendTime} IST
                        </span>
                        {onToggleSchedule && (
                          <button
                            type="button"
                            onClick={() => void onToggleSchedule(s.id, !s.enabled).catch((e) => setSchedError(e instanceof Error ? e.message : 'Toggle failed'))}
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              s.enabled ? 'bg-vt-green text-white' : 'border border-vt-line bg-vt-surface2 text-vt-muted'
                            }`}
                          >
                            {s.enabled ? 'ON' : 'OFF'}
                          </button>
                        )}
                        {onDeleteSchedule && (
                          <button
                            type="button"
                            onClick={() => void onDeleteSchedule(s.id).catch((e) => setSchedError(e instanceof Error ? e.message : 'Delete failed'))}
                            className="rounded-full p-1 text-vt-muted hover:text-red-600"
                            title="Delete schedule"
                            aria-label={`Delete schedule ${s.title}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-vt-muted">
                      {s.recipients} · {s.format} · {s.reportKey}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
