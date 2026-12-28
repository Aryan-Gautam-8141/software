'use client';

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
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
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ReportCatalogGroup, ScheduledReport, TollRecord, Vehicle, VehicleExpense } from '@/lib/types';
import { apiFetch, getApiUrl, getAuthToken } from '@/lib/api';
import { exportTextFile } from '@/lib/nativeBridge';
import { isValidEmail, isValidIndianPhone } from '@/lib/validation';

interface ChartTooltipProps {
  active?: boolean;
  payload?: { name?: string; value?: number | string; color?: string; dataKey?: string }[];
  label?: string;
  colorMap?: Record<string, string>;
}

function formatChartNum(val: number): string {
  if (!Number.isFinite(val)) return '0';
  if (Math.abs(val) >= 1000) return val.toLocaleString('en-IN', { maximumFractionDigits: 1 });
  return Number.isInteger(val) ? String(val) : val.toFixed(1);
}

function ReportsChartTooltip({ active, payload, label, colorMap }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const allZero = payload.every((entry) => Number(entry.value ?? 0) === 0);
  return (
    <div className="min-w-[172px] rounded-xl border border-vt-line bg-vt-card px-3 py-2.5 shadow-[0_12px_30px_rgba(16,32,26,0.16)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.5)]">
      <div className="mb-1.5 flex items-center justify-between gap-3 border-b border-vt-line pb-1.5">
        <span className="font-display text-xs font-extrabold tracking-wide text-vt-ink">{label}</span>
        {allZero && (
          <span className="rounded-full bg-vt-surface2 px-1.5 py-0.5 text-[9px] font-bold text-vt-muted">
            Idle / 0
          </span>
        )}
      </div>
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const num = Number(entry.value ?? 0);
          const key = String(entry.dataKey ?? '');
          const rawColor = entry.color || '';
          const dotColor =
            colorMap?.[key] || (!rawColor.startsWith('url(') && rawColor ? rawColor : '#0e7a3d');
          return (
            <div key={`${key || idx}`} className="flex items-center justify-between gap-4 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-vt-muted">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: dotColor }}
                />
                <span>{entry.name}</span>
              </span>
              <span className="font-display font-extrabold tabular-nums text-vt-ink">
                {formatChartNum(num)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface ReportsViewProps {
  reportCatalog: ReportCatalogGroup[];
  vehicles: Vehicle[];
  expenses?: VehicleExpense[];
  tolls?: TollRecord[];
  scheduledReports: ScheduledReport[];
  initialReportKey?: string | null;
  initialVehicleId?: string | null;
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
  expenses = [],
  tolls = [],
  scheduledReports,
  initialReportKey,
  initialVehicleId,
  onConsumeInitialReport,
  onCreateSchedule,
  onToggleSchedule,
  onDeleteSchedule,
}: ReportsViewProps) {
  const [selectedKey, setSelectedKey] = useState('daywise_distance');
  const [hiddenSeries, setHiddenSeries] = useState<string[]>([]);
  const chartGradPrefix = useId().replace(/:/g, '');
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

  const [phase3Error, setPhase3Error] = useState('');

  useEffect(() => {
    if (!initialReportKey) return;
    setSelectedKey(initialReportKey);
    if (initialVehicleId) {
      setSelectedVehicle(initialVehicleId);
    }
    setViewMode('OVERVIEW');
    setTableQuery('');
    const parentGrp = reportCatalog.find((g) => g.items.some((i) => i.key === initialReportKey));
    if (parentGrp) {
      setOpenGroups((prev) => ({ ...prev, [parentGrp.group]: true }));
    }
    onConsumeInitialReport?.();
  }, [initialReportKey, initialVehicleId, reportCatalog, onConsumeInitialReport]);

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
    // Phase-3 analytics cards are now computed live via useMemo from the exact same
    // scopedVehicles + expenses + tolls props as the KPI tiles & chart (zero stale drift!).
    setPhase3Error('');
  }, []);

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

  // Pure mathematical KPI calculations scoped identically across KPI tiles, Phase-3 cards & Chart!
  const scopedVehicles = useMemo(
    () => (selectedVehicle === 'ALL' ? vehicles : vehicles.filter((v) => v.id === selectedVehicle)),
    [vehicles, selectedVehicle]
  );

  const scopedRegSet = useMemo(
    () => new Set(scopedVehicles.map((v) => v.regNumber.toUpperCase())),
    [scopedVehicles]
  );

  const scopedExpenses = useMemo(() => {
    const fromMs = fromDate ? new Date(`${fromDate}T00:00:00.000+05:30`).getTime() : NaN;
    const toMs = toDate ? new Date(`${toDate}T23:59:59.999+05:30`).getTime() : NaN;
    return expenses.filter((e) => {
      if (selectedVehicle !== 'ALL' && e.vehicleId !== selectedVehicle) return false;
      const ms = new Date(`${e.spentAt}T12:00:00.000+05:30`).getTime();
      if (!Number.isNaN(fromMs) && !Number.isNaN(ms) && ms < fromMs) return false;
      if (!Number.isNaN(toMs) && !Number.isNaN(ms) && ms > toMs) return false;
      return true;
    });
  }, [expenses, selectedVehicle, fromDate, toDate]);

  const scopedTolls = useMemo(() => {
    const fromMs = fromDate ? new Date(`${fromDate}T00:00:00.000+05:30`).getTime() : NaN;
    const toMs = toDate ? new Date(`${toDate}T23:59:59.999+05:30`).getTime() : NaN;
    return tolls.filter((t) => {
      if (selectedVehicle !== 'ALL' && !scopedRegSet.has(t.vehicleReg.toUpperCase())) return false;
      const ms = new Date(t.passedAt).getTime();
      if (!Number.isNaN(fromMs) && !Number.isNaN(ms) && ms < fromMs) return false;
      if (!Number.isNaN(toMs) && !Number.isNaN(ms) && ms > toMs) return false;
      return true;
    });
  }, [tolls, selectedVehicle, scopedRegSet, fromDate, toDate]);

  const totalKm = scopedVehicles.reduce((s, v) => s + v.todayKm, 0);
  const totalMovingMin = scopedVehicles.reduce((s, v) => s + v.todayMovingMin, 0);
  const totalIdleMin = scopedVehicles.reduce((s, v) => s + v.todayIdleMin, 0);
  const totalParkedMin = scopedVehicles.reduce((s, v) => s + v.todayParkedMin, 0);
  const totalMovingHrs = totalMovingMin / 60;
  const totalIdleHrs = totalIdleMin / 60;
  const totalParkedHrs = totalParkedMin / 60;
  const overspeedCount = scopedVehicles.filter((v) => v.overspeedKm > 0).length;
  const acActive = scopedVehicles.filter((v) => v.telemetry.acOn).length;

  // Live mathematical Phase-3 analytics (never stale vs live KPI totalKm!)
  const livePhase3 = useMemo(() => {
    const evVehicles = scopedVehicles.filter((v) => v.category === 'EV' || typeof v.telemetry.socPct === 'number');
    const fuelVehicles = scopedVehicles.filter((v) => v.category !== 'EV');
    const coldChainVehicles = scopedVehicles.filter((v) => typeof v.telemetry.tempC === 'number' && v.category === 'TEMP_VAN');
    const consumedL = Number(fuelVehicles.reduce((s, v) => s + v.fuelConsumedL, 0).toFixed(1));
    const fillL = Number(fuelVehicles.reduce((s, v) => s + v.fuelFillL, 0).toFixed(1));
    const theftDropL = Number(fuelVehicles.reduce((s, v) => s + v.fuelTheftL, 0).toFixed(1));
    const fuelKm = fuelVehicles.reduce((s, v) => s + v.todayKm, 0);
    const totalExp = scopedExpenses.reduce((s, e) => s + e.amountInr, 0);
    const totalToll = scopedTolls.reduce((s, t) => s + t.amountInr, 0);
    const operatingCostInr = Number((totalExp + totalToll).toFixed(2));
    return {
      ev: {
        count: evVehicles.length,
        avgSocPct: evVehicles.length
          ? Math.round(evVehicles.reduce((s, v) => s + (v.telemetry.socPct ?? v.telemetry.batteryPct), 0) / evVehicles.length)
          : 0,
        chargingCount: evVehicles.filter((v) => v.telemetry.charging).length,
      },
      coldChain: {
        count: coldChainVehicles.length,
        breachCount: coldChainVehicles.filter((v) => (v.telemetry.tempC ?? 0) > 8).length,
      },
      fuel: {
        consumedL,
        fillL,
        theftDropL,
        avgMileageKmpl: consumedL >= 0.5 && fuelKm >= 0.5 ? Number((fuelKm / consumedL).toFixed(1)) : 0,
      },
      cost: {
        operatingCostInr,
        costPerKmInr: totalKm > 0 ? Number((operatingCostInr / totalKm).toFixed(2)) : 0,
      },
    };
  }, [scopedVehicles, scopedExpenses, scopedTolls, totalKm]);

  // Include ALL scoped vehicles in chart (removed silent .slice(0, 12) truncation!)
  const chartData = useMemo(
    () =>
      scopedVehicles.map((v) => ({
        name: v.regNumber.replace(/\s+/g, '').slice(-6),
        fullReg: v.regNumber,
        km: Number(v.todayKm.toFixed(1)),
        maxSpd: Math.round(v.maxSpeedKmph),
      })),
    [scopedVehicles]
  );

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

  // Dynamic mathematically computed summary strip for ANY of the 26 selected report categories!
  const activeReportStats = useMemo(() => {
    const cols = reportData.columns;
    const rows = filteredRows;
    const stats: { label: string; value: string; tone?: string }[] = [
      { label: 'Records', value: String(rows.length) },
    ];
    const colIdx = (match: RegExp) => cols.findIndex((c) => match.test(c));
    const numVal = (raw: unknown) => {
      const n = Number(String(raw ?? '').replace(/[^0-9.\-]/g, ''));
      return Number.isFinite(n) ? n : NaN;
    };

    const amountIdx = colIdx(/Total \(₹\)|Amount \(₹\)/i);
    if (amountIdx !== -1 && rows.length > 0) {
      const sum = rows.reduce((s, r) => s + (Number.isFinite(numVal(r[amountIdx])) ? numVal(r[amountIdx]) : 0), 0);
      stats.push({ label: 'Total Amount', value: `₹${Math.round(sum).toLocaleString('en-IN')}`, tone: 'text-[#1976d2]' });
    }
    const gstIdx = colIdx(/GST \(₹\)/i);
    if (gstIdx !== -1 && rows.length > 0) {
      const sum = rows.reduce((s, r) => s + (Number.isFinite(numVal(r[gstIdx])) ? numVal(r[gstIdx]) : 0), 0);
      stats.push({ label: 'Total GST', value: `₹${Math.round(sum).toLocaleString('en-IN')}` });
    }
    const distIdx = colIdx(/^(Today|Distance) \(km\)/i);
    if (distIdx !== -1 && rows.length > 0) {
      const sum = rows.reduce((s, r) => s + (Number.isFinite(numVal(r[distIdx])) ? numVal(r[distIdx]) : 0), 0);
      stats.push({ label: 'Sum Distance', value: `${sum.toFixed(1)} km`, tone: 'text-vt-green' });
    }
    const stopsIdx = colIdx(/No\. of Stops|^Stops$/i);
    if (stopsIdx !== -1 && rows.length > 0) {
      const sum = rows.reduce((s, r) => s + (Number.isFinite(numVal(r[stopsIdx])) ? numVal(r[stopsIdx]) : 0), 0);
      stats.push({ label: 'Total Stops', value: String(Math.round(sum)) });
    }
    const ovrIdx = colIdx(/Overspeed \(km\)/i);
    if (ovrIdx !== -1 && rows.length > 0) {
      const sum = rows.reduce((s, r) => s + (Number.isFinite(numVal(r[ovrIdx])) ? numVal(r[ovrIdx]) : 0), 0);
      stats.push({ label: 'Overspeed KM', value: `${sum.toFixed(1)} km`, tone: sum > 0 ? 'text-vt-orange' : undefined });
    }
    const ragIdx = colIdx(/R\.A\.G\. Score/i);
    if (ragIdx !== -1 && rows.length > 0) {
      const vals = rows.map((r) => numVal(r[ragIdx])).filter(Number.isFinite);
      if (vals.length > 0) {
        stats.push({ label: 'Avg R.A.G. Score', value: `${Math.round(vals.reduce((a, b) => a + b, 0) / vals.length)}/100`, tone: 'text-vt-green' });
      }
    }
    const fuelConsIdx = colIdx(/^Consumed \(L\)$/i);
    if (fuelConsIdx !== -1 && rows.length > 0) {
      const sum = rows.reduce((s, r) => s + (Number.isFinite(numVal(r[fuelConsIdx])) ? numVal(r[fuelConsIdx]) : 0), 0);
      stats.push({ label: 'Fuel Consumed', value: `${sum.toFixed(1)} L`, tone: 'text-vt-orange' });
    }
    const visitsIdx = colIdx(/Visits Today/i);
    if (visitsIdx !== -1 && rows.length > 0) {
      const sum = rows.reduce((s, r) => s + (Number.isFinite(numVal(r[visitsIdx])) ? numVal(r[visitsIdx]) : 0), 0);
      stats.push({ label: 'Total Visits', value: String(Math.round(sum)), tone: 'text-vt-green' });
    }
    const statusIdx = colIdx(/^Status$/i);
    if (statusIdx !== -1 && rows.length > 0) {
      const counts = new Map<string, number>();
      for (const r of rows) {
        const k = String(r[statusIdx] ?? '').toUpperCase();
        if (k) counts.set(k, (counts.get(k) || 0) + 1);
      }
      Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .forEach(([k, v]) => {
          stats.push({
            label: k.replace(/_/g, ' '),
            value: String(v),
            tone: /EXPIRED|REJECTED|CRITICAL|OPEN|NO_DATA/.test(k) ? 'text-red-600' : /VALID|PAID|COMPLETED|RESOLVED|MOVING|SENT/.test(k) ? 'text-vt-green' : 'text-vt-orange',
          });
        });
    }
    const navicIdx = colIdx(/^NavIC$/i);
    if (navicIdx !== -1 && rows.length > 0) {
      const yes = rows.filter((r) => String(r[navicIdx]).toUpperCase() === 'YES').length;
      stats.push({ label: 'NavIC Enabled', value: `${yes}/${rows.length}`, tone: 'text-vt-green' });
    }
    return stats.slice(0, 6);
  }, [reportData.columns, filteredRows]);

  // Dynamic mathematically derived chart spec for ALL 26 report categories!
  const activeChart = useMemo<{
    title: string;
    subtitle: string;
    data: Record<string, string | number>[];
    series: { key: string; name: string; color: string; yAxis?: 'left' | 'right' }[];
    dualAxis?: boolean;
  }>(() => {
    const cols = reportData.columns;
    const rows = filteredRows;
    const colIdx = (match: RegExp) => cols.findIndex((c) => match.test(c));
    const numVal = (raw: unknown) => {
      const n = Number(String(raw ?? '').replace(/[^0-9.\-]/g, ''));
      return Number.isFinite(n) ? n : 0;
    };
    const shortLabel = (raw: unknown) => {
      const s = String(raw ?? '—');
      return s.length > 14 ? s.replace(/\s+/g, '').slice(-8) : s;
    };
    const countBy = (idx: number, label = 'Count') => {
      if (idx === -1) return [];
      const map = new Map<string, number>();
      for (const r of rows) {
        const k = String(r[idx] ?? 'Unknown').trim() || 'Unknown';
        map.set(k, (map.get(k) || 0) + 1);
      }
      return Array.from(map.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 15)
        .map(([name, val]) => ({ name: name.replace(/_/g, ' '), [label]: val }));
    };
    const sumBy = (keyIdx: number, valIdx: number, valKey: string) => {
      if (keyIdx === -1 || valIdx === -1) return [];
      const map = new Map<string, number>();
      for (const r of rows) {
        const k = shortLabel(r[keyIdx]);
        map.set(k, Number(((map.get(k) || 0) + numVal(r[valIdx])).toFixed(2)));
      }
      return Array.from(map.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 15)
        .map(([name, val]) => ({ name, [valKey]: val }));
    };

    switch (selectedKey) {
      case 'daywise_distance':
        return {
          title: `Today Distance (km) & Max Speed (km/h) — ${selectedVehicle === 'ALL' ? `All Fleet (${chartData.length})` : scopedVehicles[0]?.regNumber || 'Vehicle'}`,
          subtitle: 'Dual axis: km (left) · km/h (right)',
          data: chartData,
          series: [
            { key: 'km', name: 'Distance (km)', color: '#0e7a3d', yAxis: 'left' },
            { key: 'maxSpd', name: 'Max Speed (km/h)', color: '#f2790d', yAxis: 'right' },
          ],
          dualAxis: true,
        };
      case 'trip_summary':
        return {
          title: 'Moving vs Parked Time (min) per Vehicle',
          subtitle: 'Minutes from live IST trip counters',
          data: scopedVehicles.map((v) => ({
            name: v.regNumber.replace(/\s+/g, '').slice(-6),
            moving: Math.round(v.todayMovingMin),
            parked: Math.round(v.todayParkedMin),
          })),
          series: [
            { key: 'moving', name: 'Moving (min)', color: '#0e7a3d' },
            { key: 'parked', name: 'Parked (min)', color: '#1976d2' },
          ],
        };
      case 'stoppage_idle':
        return {
          title: 'Idle % of Active Time & Stop Count per Vehicle',
          subtitle: 'Dual axis: Idle % (left) · Stops (right)',
          data: scopedVehicles.map((v) => {
            const activeMin = v.todayMovingMin + v.todayIdleMin;
            return {
              name: v.regNumber.replace(/\s+/g, '').slice(-6),
              idlePct: activeMin > 0 ? Number(((v.todayIdleMin / activeMin) * 100).toFixed(1)) : 0,
              stops: v.stopsCount,
            };
          }),
          series: [
            { key: 'idlePct', name: 'Idle % of Active', color: '#f2790d', yAxis: 'left' },
            { key: 'stops', name: 'No. of Stops', color: '#1976d2', yAxis: 'right' },
          ],
          dualAxis: true,
        };
      case 'speed_vs_distance':
        return {
          title: 'Avg vs Max Speed (km/h) & Overspeed Distance (km)',
          subtitle: 'Dual axis: km/h (left) · Overspeed km (right)',
          data: scopedVehicles.map((v) => ({
            name: v.regNumber.replace(/\s+/g, '').slice(-6),
            avgSpd: Math.round(v.avgSpeedKmph),
            maxSpd: Math.round(v.maxSpeedKmph),
            ovrKm: Number(v.overspeedKm.toFixed(1)),
          })),
          series: [
            { key: 'avgSpd', name: 'Avg Speed (km/h)', color: '#0e7a3d', yAxis: 'left' },
            { key: 'maxSpd', name: 'Max Speed (km/h)', color: '#f2790d', yAxis: 'left' },
            { key: 'ovrKm', name: 'Overspeed (km)', color: '#dc2626', yAxis: 'right' },
          ],
          dualAxis: true,
        };
      case 'object_status':
        return {
          title: 'Signal Fix Age (seconds) by Vehicle',
          subtitle: 'Live time since last packet received',
          data: rows.map((r) => ({ name: shortLabel(r[colIdx(/^Vehicle$/i)]), age: numVal(r[colIdx(/Fix Age/i)]) })),
          series: [{ key: 'age', name: 'Fix Age (s)', color: '#1976d2' }],
        };
      case 'ignition_ac':
        return {
          title: 'External Voltage (V) & Backup Battery (%)',
          subtitle: 'Dual axis: Voltage (left) · Battery % (right)',
          data: scopedVehicles.map((v) => ({
            name: v.regNumber.replace(/\s+/g, '').slice(-6),
            volt: Number(v.telemetry.externalVoltage.toFixed(1)),
            batt: Math.round(v.telemetry.batteryPct),
          })),
          series: [
            { key: 'volt', name: 'Ext. Voltage (V)', color: '#0e7a3d', yAxis: 'left' },
            { key: 'batt', name: 'Battery (%)', color: '#1976d2', yAxis: 'right' },
          ],
          dualAxis: true,
        };
      case 'sensor_diagnostics':
        return {
          title: 'GPS Satellites & External Voltage (V)',
          subtitle: 'Dual axis: Satellites (left) · Voltage V (right)',
          data: scopedVehicles.map((v) => ({
            name: v.regNumber.replace(/\s+/g, '').slice(-6),
            sats: v.telemetry.satellites,
            volt: Number(v.telemetry.externalVoltage.toFixed(1)),
          })),
          series: [
            { key: 'sats', name: 'Satellites', color: '#0e7a3d', yAxis: 'left' },
            { key: 'volt', name: 'Ext. Voltage (V)', color: '#f2790d', yAxis: 'right' },
          ],
          dualAxis: true,
        };
      case 'fuel_fill_drain':
        return {
          title: 'Fuel Consumed, Filled & Theft/Drop (L) — Non-EV',
          subtitle: 'EV vehicles excluded automatically',
          data: scopedVehicles
            .filter((v) => v.category !== 'EV')
            .map((v) => ({
              name: v.regNumber.replace(/\s+/g, '').slice(-6),
              used: Number(v.fuelConsumedL.toFixed(1)),
              filled: Number(v.fuelFillL.toFixed(1)),
              theft: Number(v.fuelTheftL.toFixed(1)),
            })),
          series: [
            { key: 'used', name: 'Consumed (L)', color: '#f2790d' },
            { key: 'filled', name: 'Filled (L)', color: '#0e7a3d' },
            { key: 'theft', name: 'Theft/Drop (L)', color: '#dc2626' },
          ],
        };
      case 'temperature_coldchain':
        return {
          title: 'Cold-Chain Temperature (°C) & Humidity (%)',
          subtitle: 'Dual axis: °C (left) · Humidity % (right)',
          data: scopedVehicles
            .filter((v) => typeof v.telemetry.tempC === 'number')
            .map((v) => ({
              name: v.regNumber.replace(/\s+/g, '').slice(-6),
              temp: Number(v.telemetry.tempC?.toFixed(1) ?? 0),
              hum: v.telemetry.humidityPct ?? 0,
            })),
          series: [
            { key: 'temp', name: 'Temp (°C)', color: '#0284c7', yAxis: 'left' },
            { key: 'hum', name: 'Humidity (%)', color: '#0e7a3d', yAxis: 'right' },
          ],
          dualAxis: true,
        };
      case 'ev_bms':
        return {
          title: 'EV / BMS State of Charge (%) & Voltage (V)',
          subtitle: 'Dual axis: SOC % (left) · Voltage V (right)',
          data: scopedVehicles
            .filter((v) => v.category === 'EV' || typeof v.telemetry.socPct === 'number')
            .map((v) => ({
              name: v.regNumber.replace(/\s+/g, '').slice(-6),
              soc: v.telemetry.socPct ?? v.telemetry.batteryPct,
              volt: Number(v.telemetry.externalVoltage.toFixed(1)),
            })),
          series: [
            { key: 'soc', name: 'SOC (%)', color: '#0e7a3d', yAxis: 'left' },
            { key: 'volt', name: 'Voltage (V)', color: '#1976d2', yAxis: 'right' },
          ],
          dualAxis: true,
        };
      case 'driver_rag':
        return {
          title: 'Driver R.A.G. Safety Score (0–100) & Risk Events',
          subtitle: 'Formula: 100 − Harsh×3 − Rapid×2 − Overspeed×2',
          data: rows.map((r) => ({
            name: String(r[colIdx(/^Driver$/i)] ?? '—').split(' ')[0],
            score: numVal(r[colIdx(/R\.A\.G\. Score/i)]),
            events:
              numVal(r[colIdx(/Harsh Brake/i)]) +
              numVal(r[colIdx(/Rapid Accel/i)]) +
              numVal(r[colIdx(/Overspeed/i)]),
          })),
          series: [
            { key: 'score', name: 'R.A.G. Score', color: '#0e7a3d', yAxis: 'left' },
            { key: 'events', name: 'Total Incidents', color: '#dc2626', yAxis: 'right' },
          ],
          dualAxis: true,
        };
      case 'driver_activity':
        return {
          title: 'Assigned Vehicle Distance (km) by Driver',
          subtitle: 'Live today km of each driver’s assigned vehicle',
          data: rows.map((r) => ({
            name: String(r[colIdx(/^Driver$/i)] ?? '—').split(' ')[0],
            km: numVal(r[colIdx(/Today \(km\)/i)]),
          })),
          series: [{ key: 'km', name: 'Today (km)', color: '#0e7a3d' }],
        };
      case 'alert_summary':
      case 'overspeed_summary':
      case 'video_adas_dms':
        return {
          title: `${selectedMeta?.label || 'Alerts'} — Count by Vehicle`,
          subtitle: 'Grouped from filtered report rows',
          data: countBy(colIdx(/^Vehicle$/i), 'count'),
          series: [{ key: 'count', name: 'Alert Count', color: selectedKey === 'video_adas_dms' ? '#7c3aed' : '#dc2626' }],
        };
      case 'geofence_inout':
        return {
          title: 'Geofence Assigned Vehicles & Tolerance (m)',
          subtitle: 'Dual axis: Assigned Vehicles (left) · Tolerance m (right)',
          data: rows.map((r) => ({
            name: shortLabel(r[colIdx(/^Geofence$/i)]),
            assigned: numVal(r[colIdx(/^Assigned$/i)]),
            tol: numVal(r[colIdx(/Tolerance/i)]),
          })),
          series: [
            { key: 'assigned', name: 'Assigned Vehicles', color: '#0e7a3d', yAxis: 'left' },
            { key: 'tol', name: 'Tolerance (m)', color: '#f2790d', yAxis: 'right' },
          ],
          dualAxis: true,
        };
      case 'poi_visit':
        return {
          title: 'POI Visits Today',
          subtitle: 'Total arrivals per saved landmark',
          data: rows.map((r) => ({
            name: shortLabel(r[colIdx(/^POI Name$/i)]),
            visits: numVal(r[colIdx(/Visits Today/i)]),
          })),
          series: [{ key: 'visits', name: 'Visits Today', color: '#0e7a3d' }],
        };
      case 'documents_expiry':
      case 'command_logs':
      case 'technician_jobs':
      case 'support_tickets':
        return {
          title: `${selectedMeta?.label || selectedKey} — Breakdown by Status`,
          subtitle: 'Counted live from filtered report rows',
          data: countBy(colIdx(/^Status$/i), 'count'),
          series: [{ key: 'count', name: 'Records', color: '#1976d2' }],
        };
      case 'ais140_certificates':
        return {
          title: 'AIS-140 Fitment Certificates by RTO Code',
          subtitle: 'Counted live from issued certificates',
          data: countBy(colIdx(/^RTO$/i), 'count'),
          series: [{ key: 'count', name: 'Certificates', color: '#0e7a3d' }],
        };
      case 'coin_banking':
        return {
          title: 'Coin & Wallet Ledger Total by Transaction Type',
          subtitle: 'Summed mathematically from ledger rows',
          data: sumBy(colIdx(/^Type$/i), colIdx(/^Amount$/i), 'amount'),
          series: [{ key: 'amount', name: 'Total Amount', color: '#f2790d' }],
        };
      case 'subscription_billing':
        return {
          title: 'Invoice Total (₹) & GST (₹)',
          subtitle: 'Actual billed INR per invoice',
          data: rows.map((r) => ({
            name: shortLabel(r[colIdx(/^Invoice #$/i)]),
            total: numVal(r[colIdx(/Total \(₹\)/i)]),
            gst: numVal(r[colIdx(/GST \(₹\)/i)]),
          })),
          series: [
            { key: 'total', name: 'Total (₹)', color: '#0e7a3d' },
            { key: 'gst', name: 'GST (₹)', color: '#1976d2' },
          ],
        };
      case 'toll_summary':
        return {
          title: 'FASTag Toll Spend (₹) by Vehicle',
          subtitle: 'Summed mathematically from filtered toll crossings',
          data: sumBy(colIdx(/^Vehicle$/i), colIdx(/Amount \(₹\)/i), 'amount'),
          series: [{ key: 'amount', name: 'Toll (₹)', color: '#1976d2' }],
        };
      case 'expense_summary':
        return {
          title: 'Vehicle Expenses (₹) by Category',
          subtitle: 'Summed mathematically from filtered expense logs',
          data: sumBy(colIdx(/^Category$/i), colIdx(/Amount \(₹\)/i), 'amount'),
          series: [{ key: 'amount', name: 'Amount (₹)', color: '#f2790d' }],
        };
      default:
        return {
          title: `Today Distance (km) & Max Speed (km/h) — ${selectedVehicle === 'ALL' ? `All Fleet (${chartData.length})` : scopedVehicles[0]?.regNumber || 'Vehicle'}`,
          subtitle: 'Dual axis: km (left) · km/h (right)',
          data: chartData,
          series: [
            { key: 'km', name: 'Distance (km)', color: '#0e7a3d', yAxis: 'left' },
            { key: 'maxSpd', name: 'Max Speed (km/h)', color: '#f2790d', yAxis: 'right' },
          ],
          dualAxis: true,
        };
    }
  }, [selectedKey, selectedMeta?.label, reportData.columns, filteredRows, scopedVehicles, selectedVehicle, chartData]);

  useEffect(() => {
    setHiddenSeries([]);
  }, [selectedKey]);

  const toggleSeries = (key: string) => {
    setHiddenSeries((prev) => {
      if (prev.includes(key)) return prev.filter((k) => k !== key);
      if (activeChart.series.length - prev.length <= 1) return prev;
      return [...prev, key];
    });
  };

  const chartStats = useMemo(() => {
    if (activeChart.data.length === 0 || activeChart.series.length === 0) return null;
    const primary = activeChart.series[0];
    let peakVal = -Infinity;
    let peakLabel = '';
    let sum = 0;
    let nonZeroCount = 0;
    for (const row of activeChart.data) {
      const v = Number(row[primary.key] ?? 0);
      if (!Number.isFinite(v)) continue;
      sum += v;
      if (v > 0) nonZeroCount += 1;
      if (v > peakVal) {
        peakVal = v;
        peakLabel = String(row.name ?? '');
      }
    }
    const unitMatch = primary.name.match(/\(([^)]+)\)/);
    return {
      peakLabel: peakVal > 0 ? peakLabel : '',
      peakVal: peakVal > 0 ? peakVal : 0,
      avgVal: nonZeroCount > 0 ? sum / nonZeroCount : 0,
      unit: unitMatch ? unitMatch[1] : '',
    };
  }, [activeChart]);

  const seriesColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const s of activeChart.series) map[s.key] = s.color;
    return map;
  }, [activeChart.series]);

  const themeTickColor = (hex?: string) => {
    if (hex === '#0e7a3d') return 'var(--vt-chart-green)';
    if (hex === '#f2790d') return 'var(--vt-chart-orange)';
    return hex || 'var(--vt-muted)';
  };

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

            {/* Phase 3: EV / BMS, Cold-Chain, Fuel & Cost-per-KM Strip (live pure math!) */}
            {phase3Error ? (
              <div className="rounded-xl border border-vt-orange/30 bg-vt-orangeSoft px-3 py-2 text-xs font-semibold text-[#9a4600]">
                Fleet analytics unavailable: {phase3Error}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="vt-card p-3">
                  <div className="text-[10px] font-bold uppercase text-vt-muted">EV / BMS Fleet</div>
                  <div className="font-display text-sm font-extrabold text-vt-green">{livePhase3.ev.avgSocPct}% Avg SOC</div>
                  <div className="text-[10px] text-vt-muted">{livePhase3.ev.count} EVs · {livePhase3.ev.chargingCount} charging</div>
                </div>
                <div className="vt-card p-3">
                  <div className="text-[10px] font-bold uppercase text-vt-muted">Cold-Chain Reefer</div>
                  <div className={`font-display text-sm font-extrabold ${livePhase3.coldChain.breachCount > 0 ? 'text-red-600' : 'text-[#0284c7]'}`}>
                    {livePhase3.coldChain.breachCount} Breaches
                  </div>
                  <div className="text-[10px] text-vt-muted">{livePhase3.coldChain.count} temp-monitored</div>
                </div>
                <div className="vt-card p-3">
                  <div className="text-[10px] font-bold uppercase text-vt-muted">Fuel Balance (Non-EV)</div>
                  <div className="font-display text-sm font-extrabold text-vt-orange">{livePhase3.fuel.consumedL} L used</div>
                  <div className="text-[10px] text-vt-muted">
                    Fill {livePhase3.fuel.fillL} L · Drop {livePhase3.fuel.theftDropL} L
                    {livePhase3.fuel.avgMileageKmpl > 0 ? ` · ${livePhase3.fuel.avgMileageKmpl} km/L` : ''}
                  </div>
                </div>
                <div className="vt-card p-3">
                  <div className="text-[10px] font-bold uppercase text-vt-muted">Operating Cost</div>
                  <div className="font-display text-sm font-extrabold text-[#1976d2] dark:text-blue-400">₹{livePhase3.cost.costPerKmInr.toFixed(2)}/km</div>
                  <div className="text-[10px] text-vt-muted">
                    Total ₹{livePhase3.cost.operatingCostInr.toLocaleString('en-IN')} ÷ {totalKm.toFixed(1)} km
                  </div>
                </div>
              </div>
            )}

            {/* Dynamic Recharts Graph — reflects the currently selected Report Category! */}
            <div className="vt-card relative overflow-hidden p-4 sm:p-5">
              <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-vt-green via-emerald-400/60 to-vt-orange" />

              <div className="mb-3 flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="font-display text-sm font-bold text-vt-ink">{activeChart.title}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10.5px] font-semibold text-vt-muted">
                    <span>{activeChart.subtitle}</span>
                    {chartStats && chartStats.peakVal > 0 && (
                      <>
                        <span className="text-vt-line">•</span>
                        <span>
                          Peak:{' '}
                          <span className="font-bold text-vt-ink">
                            {chartStats.peakLabel} ({formatChartNum(chartStats.peakVal)}{chartStats.unit ? ` ${chartStats.unit}` : ''})
                          </span>
                        </span>
                        <span className="text-vt-line">•</span>
                        <span>
                          Active Avg:{' '}
                          <span className="font-bold text-vt-ink">
                            {formatChartNum(chartStats.avgVal)}{chartStats.unit ? ` ${chartStats.unit}` : ''}
                          </span>
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {/* Interactive Series Pill Legend */}
                {activeChart.series.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeChart.series.map((s) => {
                      const hidden = hiddenSeries.includes(s.key);
                      return (
                        <button
                          key={s.key}
                          type="button"
                          onClick={() => toggleSeries(s.key)}
                          aria-pressed={!hidden}
                          title={hidden ? `Show ${s.name}` : `Hide ${s.name}`}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                            hidden
                              ? 'border-vt-line bg-vt-surface2 text-vt-muted opacity-55 hover:opacity-100'
                              : 'border-vt-line bg-vt-card text-vt-ink shadow-sm hover:border-slate-300 dark:hover:border-slate-600'
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: hidden ? '#94a3b8' : s.color }}
                          />
                          <span>{s.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {activeChart.data.length === 0 ? (
                <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-vt-line bg-vt-surface2/50 text-xs font-medium text-vt-muted">
                  No data available to chart for the current filters.
                </div>
              ) : (
                <div className="overflow-x-auto pb-1">
                  <div
                    className="h-60"
                    style={{
                      minWidth: activeChart.data.length > 14 ? `${activeChart.data.length * 56}px` : '100%',
                    }}
                  >
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={activeChart.data}
                        barGap={4}
                        barCategoryGap="24%"
                        margin={{ top: 10, right: activeChart.dualAxis ? 8 : 12, left: 0, bottom: activeChart.data.length > 10 ? 12 : 4 }}
                      >
                        <defs>
                          {activeChart.series.map((s) => (
                            <linearGradient
                              key={s.key}
                              id={`${chartGradPrefix}-${s.key}`}
                              x1="0"
                              y1="0"
                              x2="0"
                              y2="1"
                            >
                              <stop offset="0%" stopColor={s.color} stopOpacity={0.95} />
                              <stop offset="100%" stopColor={s.color} stopOpacity={0.7} />
                            </linearGradient>
                          ))}
                        </defs>
                        <CartesianGrid vertical={false} strokeDasharray="4 4" stroke="var(--vt-line)" />
                        <XAxis
                          dataKey="name"
                          axisLine={{ stroke: 'var(--vt-line)' }}
                          tickLine={false}
                          tick={{ fontSize: 10.5, fontWeight: 600, fill: 'var(--vt-muted)' }}
                          interval={0}
                          angle={activeChart.data.length > 10 ? -24 : 0}
                          textAnchor={activeChart.data.length > 10 ? 'end' : 'middle'}
                          height={activeChart.data.length > 10 ? 48 : 30}
                          dy={4}
                        />
                        <YAxis
                          yAxisId="left"
                          axisLine={false}
                          tickLine={false}
                          width={42}
                          tick={{
                            fontSize: 10.5,
                            fontWeight: 600,
                            fill: activeChart.dualAxis ? themeTickColor(activeChart.series[0]?.color) : 'var(--vt-muted)',
                          }}
                        />
                        {activeChart.dualAxis && (
                          <YAxis
                            yAxisId="right"
                            orientation="right"
                            axisLine={false}
                            tickLine={false}
                            width={38}
                            tick={{
                              fontSize: 10.5,
                              fontWeight: 600,
                              fill: themeTickColor(activeChart.series[1]?.color),
                            }}
                          />
                        )}
                        <Tooltip
                          cursor={{ fill: 'rgb(var(--vt-green-rgb) / 0.06)', radius: 8 }}
                          content={<ReportsChartTooltip colorMap={seriesColorMap} />}
                        />
                        {activeChart.series
                          .filter((s) => !hiddenSeries.includes(s.key))
                          .map((s) => (
                            <Bar
                              key={s.key}
                              yAxisId={activeChart.dualAxis ? s.yAxis || 'left' : 'left'}
                              dataKey={s.key}
                              name={s.name}
                              fill={`url(#${chartGradPrefix}-${s.key})`}
                              radius={[7, 7, 2, 2]}
                              maxBarSize={26}
                              animationDuration={450}
                            />
                          ))}
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </div>

            {/* Active Report Title + Live Calculated Summary Strip + Table Search + Data Table */}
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

              {activeReportStats.length > 0 && !loading && (
                <div className="flex flex-wrap gap-2 border-b border-vt-line bg-vt-card px-3.5 py-2.5">
                  {activeReportStats.map((st) => (
                    <div key={st.label} className="rounded-xl border border-vt-line bg-vt-surface2 px-3 py-1.5">
                      <div className="text-[9px] font-bold uppercase tracking-wider text-vt-muted">{st.label}</div>
                      <div className={`font-display text-xs font-extrabold ${st.tone || 'text-vt-ink'}`}>{st.value}</div>
                    </div>
                  ))}
                </div>
              )}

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
                    {selectedKey === 'daywise_distance' && filteredRows.length > 0 && !tableQuery.trim() && (
                      <tfoot className="border-t-2 border-vt-line bg-vt-surface2 font-display text-[11px] font-extrabold text-vt-ink">
                        <tr>
                          <td className="px-2.5 py-2.5">TOTAL ({scopedVehicles.length})</td>
                          <td className="px-2.5 py-2.5">—</td>
                          <td className="px-2.5 py-2.5">—</td>
                          <td className="px-2.5 py-2.5 text-[#0e7a3d]">{totalKm.toFixed(1)}</td>
                          <td className="px-2.5 py-2.5">{Math.round(totalMovingMin)}</td>
                          <td className="px-2.5 py-2.5">{Math.round(totalIdleMin)}</td>
                          <td className="px-2.5 py-2.5">{Math.round(totalParkedMin)}</td>
                          <td className="px-2.5 py-2.5">
                            {totalMovingMin > 0 ? `${Math.round(totalKm / (totalMovingMin / 60))} km/h` : '0 km/h'}
                          </td>
                          <td className="px-2.5 py-2.5">
                            {Math.round(scopedVehicles.reduce((m, v) => Math.max(m, v.maxSpeedKmph), 0))} km/h
                          </td>
                          <td className="px-2.5 py-2.5">
                            {scopedVehicles.reduce((s, v) => s + v.odometerKm, 0).toFixed(1)}
                          </td>
                          <td className="px-2.5 py-2.5">—</td>
                        </tr>
                      </tfoot>
                    )}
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
                  setSchedError('Recipient email or 10-digit WhatsApp number is required.');
                  return;
                }
                if (!schedEmailCh && !schedWaCh) {
                  setSchedError('Select at least one delivery channel.');
                  return;
                }
                const recTokens = schedRecipients.split(',').map((s) => s.trim()).filter(Boolean);
                const badToken = recTokens.find((t) => !isValidEmail(t) && !isValidIndianPhone(t));
                if (badToken) {
                  setSchedError(`Invalid recipient "${badToken}". Enter a valid email or 10-digit mobile number.`);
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
