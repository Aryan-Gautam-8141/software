'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Car,
  Check,
  ChevronDown,
  Download,
  FileText,
  FileWarning,
  Pencil,
  Phone,
  Plus,
  ReceiptIndianRupee,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { Driver, TollRecord, Vehicle, VehicleDocument, VehicleExpense } from '@/lib/types';
import { formatInr, formatTimeIst } from '@/lib/format';
import { exportTextFile } from '@/lib/nativeBridge';
import {
  formatDateShort,
  formatPhoneDisplay,
  isValidIndianDl,
  isValidIndianPhone,
  isValidIndianReg,
  sanitizePhoneInput,
} from '@/lib/validation';

interface DriversAndDocsViewProps {
  drivers: Driver[];
  documents: VehicleDocument[];
  tolls: TollRecord[];
  expenses?: VehicleExpense[];
  vehicles?: Vehicle[];
  initialSubTab?: 'DRIVERS' | 'DOCS' | 'TOLLS' | 'EXPENSES' | null;
  initialVehicleId?: string | null;
  onConsumeInitialContext?: () => void;
  onCall: (name: string, phone: string) => void;
  onAddDriver?: (payload: Record<string, unknown>) => Promise<void>;
  onUpdateDriver?: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onDeleteDriver?: (id: string) => Promise<void>;
  onAddDocument?: (payload: Record<string, unknown>) => Promise<void>;
  onUpdateDocument?: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onDeleteDocument?: (id: string) => Promise<void>;
  onAddToll?: (payload: Record<string, unknown>) => Promise<void>;
  onUpdateToll?: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onDeleteToll?: (id: string) => Promise<void>;
  onAddExpense?: (payload: Record<string, unknown>) => Promise<void>;
  onUpdateExpense?: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onDeleteExpense?: (id: string) => Promise<void>;
}

const DOC_TYPES = ['RC', 'INSURANCE', 'PUC', 'PERMIT', 'FITNESS', 'AIS140_CERT', 'DL'] as const;
const EXP_CATEGORIES = ['FUEL', 'SERVICE', 'TOLL', 'INSURANCE', 'TYRE', 'PERMIT', 'OTHER'] as const;

function dateKeyIst(offsetDays = 0): string {
  const target = new Date(Date.now() + offsetDays * 86400_000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(target);
  const p = (t: string) => parts.find((x) => x.type === t)?.value || '';
  return `${p('year')}-${p('month')}-${p('day')}`;
}

function getLicenseStatus(expiryDate: string): { status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED'; daysLeft: number } {
  const expMs = new Date(`${expiryDate}T23:59:59.999+05:30`).getTime();
  if (Number.isNaN(expMs)) return { status: 'VALID', daysLeft: 999 };
  const daysLeft = Math.floor((expMs - Date.now()) / 86400_000);
  if (daysLeft < 0) return { status: 'EXPIRED', daysLeft };
  if (daysLeft <= 30) return { status: 'EXPIRING_SOON', daysLeft };
  return { status: 'VALID', daysLeft };
}

function getInitials(name: string): string {
  const parts = (name || '?').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

function csvCell(v: string | number | undefined | null): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function buildCsv(headers: string[], rows: (string | number | undefined | null)[][]): string {
  return [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n');
}

function StyledSelect({
  className = '',
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select
        {...props}
        className={`vt-pill-input w-full appearance-none bg-vt-card py-2 pl-3 pr-8 text-xs font-medium text-vt-ink ${className}`}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
    </div>
  );
}

export default function DriversAndDocsView({
  drivers,
  documents,
  tolls,
  expenses = [],
  vehicles = [],
  initialSubTab,
  initialVehicleId,
  onConsumeInitialContext,
  onCall,
  onAddDriver,
  onUpdateDriver,
  onDeleteDriver,
  onAddDocument,
  onUpdateDocument,
  onDeleteDocument,
  onAddToll,
  onUpdateToll,
  onDeleteToll,
  onAddExpense,
  onUpdateExpense,
  onDeleteExpense,
}: DriversAndDocsViewProps) {
  const [sub, setSub] = useState<'DRIVERS' | 'DOCS' | 'TOLLS' | 'EXPENSES'>('DRIVERS');
  const [formErr, setFormErr] = useState('');
  const [addDriverErr, setAddDriverErr] = useState('');
  const [showAddDriver, setShowAddDriver] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [drvStatusFilter, setDrvStatusFilter] = useState<'ALL' | 'VALID' | 'EXPIRING_SOON' | 'EXPIRED'>('ALL');
  const [drvGradeFilter, setDrvGradeFilter] = useState<'ALL' | 'G' | 'A' | 'R'>('ALL');
  const [docStatusFilter, setDocStatusFilter] = useState<'ALL' | 'VALID' | 'EXPIRING_SOON' | 'EXPIRED'>('ALL');
  const [docTypeFilter, setDocTypeFilter] = useState<string>('ALL');
  const [expVehicleFilter, setExpVehicleFilter] = useState<string>('ALL');
  const [expCategoryFilter, setExpCategoryFilter] = useState<string>('ALL');

  // Create forms
  const [drvForm, setDrvForm] = useState({
    name: '',
    phone: '',
    licenseNumber: '',
    licenseExpiry: dateKeyIst(365),
    rfidTag: '',
    assignedVehicleId: '',
  });
  const [docForm, setDocForm] = useState({
    vehicleId: '',
    docType: 'INSURANCE',
    docNumber: '',
    issueDate: dateKeyIst(0),
    expiryDate: dateKeyIst(180),
  });
  const [tollForm, setTollForm] = useState({
    vehicleReg: '',
    tollPlaza: '',
    highway: 'NH-48',
    amountInr: 250,
    fastagRef: '',
  });
  const [expForm, setExpForm] = useState({
    vehicleId: '',
    category: 'FUEL',
    amountInr: 2500,
    odometerKm: '',
    spentAt: dateKeyIst(0),
    vendor: '',
    notes: '',
  });

  // Inline edit states
  const [editDriverId, setEditDriverId] = useState<string | null>(null);
  const [editDriverForm, setEditDriverForm] = useState({
    name: '',
    phone: '',
    licenseNumber: '',
    licenseExpiry: '',
    rfidTag: '',
    assignedVehicleId: '',
  });
  const [editDocId, setEditDocId] = useState<string | null>(null);
  const [editDocForm, setEditDocForm] = useState({
    vehicleId: '',
    docType: 'INSURANCE',
    docNumber: '',
    issueDate: '',
    expiryDate: '',
  });
  const [editTollId, setEditTollId] = useState<string | null>(null);
  const [editTollForm, setEditTollForm] = useState({
    vehicleReg: '',
    tollPlaza: '',
    highway: '',
    amountInr: 0,
    fastagRef: '',
  });
  const [editExpId, setEditExpId] = useState<string | null>(null);
  const [editExpForm, setEditExpForm] = useState({
    vehicleId: '',
    category: 'FUEL',
    amountInr: 0,
    odometerKm: '',
    spentAt: '',
    vendor: '',
    notes: '',
  });

  const vehicleMap = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);

  useEffect(() => {
    if (!initialSubTab) return;
    setSub(initialSubTab);
    setConfirmDeleteId(null);
    setFormErr('');
    if (initialVehicleId) {
      const matched = vehicles.find((v) => v.id === initialVehicleId);
      if (initialSubTab === 'EXPENSES') {
        setExpVehicleFilter(initialVehicleId);
        setExpForm((prev) => ({ ...prev, vehicleId: initialVehicleId }));
        setSearch('');
      } else if (initialSubTab === 'DOCS') {
        setDocForm((prev) => ({ ...prev, vehicleId: initialVehicleId }));
        setDocStatusFilter('ALL');
        setDocTypeFilter('ALL');
        setSearch(matched ? matched.regNumber : '');
      } else if (initialSubTab === 'TOLLS' && matched) {
        setTollForm((prev) => ({ ...prev, vehicleReg: matched.regNumber }));
        setSearch(matched.regNumber);
      }
    }
    onConsumeInitialContext?.();
  }, [initialSubTab, initialVehicleId, vehicles, onConsumeInitialContext]);
  const effectiveDocVehId =
    docForm.vehicleId && vehicleMap.has(docForm.vehicleId) ? docForm.vehicleId : vehicles[0]?.id || '';
  const effectiveExpVehId =
    expForm.vehicleId && vehicleMap.has(expForm.vehicleId) ? expForm.vehicleId : vehicles[0]?.id || '';

  const runSafe = async (key: string, fn: () => Promise<void>) => {
    setFormErr('');
    setBusyKey(key);
    try {
      await fn();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyKey(null);
    }
  };

  // Filtered datasets
  const q = search.trim().toLowerCase();

  const filteredDrivers = useMemo(() => {
    return drivers.filter((d) => {
      const ls = getLicenseStatus(d.licenseExpiry);
      if (drvStatusFilter !== 'ALL' && ls.status !== drvStatusFilter) return false;
      if (drvGradeFilter !== 'ALL' && d.safetyGrade !== drvGradeFilter) return false;
      if (!q) return true;
      const veh = d.assignedVehicleId ? vehicleMap.get(d.assignedVehicleId) : undefined;
      return (
        d.name.toLowerCase().includes(q) ||
        d.phone.toLowerCase().includes(q) ||
        d.licenseNumber.toLowerCase().includes(q) ||
        (d.rfidTag || '').toLowerCase().includes(q) ||
        (veh?.regNumber || '').toLowerCase().includes(q)
      );
    });
  }, [drivers, drvStatusFilter, drvGradeFilter, q, vehicleMap]);

  const filteredDocuments = useMemo(() => {
    return documents.filter((doc) => {
      if (docStatusFilter !== 'ALL' && doc.status !== docStatusFilter) return false;
      if (docTypeFilter !== 'ALL' && doc.docType !== docTypeFilter) return false;
      if (!q) return true;
      return (
        doc.regNumber.toLowerCase().includes(q) ||
        doc.docType.toLowerCase().includes(q) ||
        doc.docNumber.toLowerCase().includes(q)
      );
    });
  }, [documents, docStatusFilter, docTypeFilter, q]);

  const filteredTolls = useMemo(() => {
    return tolls.filter((t) => {
      if (!q) return true;
      return (
        t.vehicleReg.toLowerCase().includes(q) ||
        t.tollPlaza.toLowerCase().includes(q) ||
        t.highway.toLowerCase().includes(q) ||
        (t.fastagRef || '').toLowerCase().includes(q)
      );
    });
  }, [tolls, q]);

  const filteredExpenses = useMemo(() => {
    return expenses.filter((e) => {
      if (expVehicleFilter !== 'ALL' && e.vehicleId !== expVehicleFilter) return false;
      if (expCategoryFilter !== 'ALL' && e.category !== expCategoryFilter) return false;
      if (!q) return true;
      return (
        e.regNumber.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        (e.vendor || '').toLowerCase().includes(q) ||
        (e.notes || '').toLowerCase().includes(q)
      );
    });
  }, [expenses, expVehicleFilter, expCategoryFilter, q]);

  // Summaries
  const totalExpenses = expenses.reduce((s, e) => s + e.amountInr, 0);
  const totalTolls = tolls.reduce((s, t) => s + t.amountInr, 0);
  const filteredTollSum = filteredTolls.reduce((s, t) => s + t.amountInr, 0);
  const filteredExpSum = filteredExpenses.reduce((s, e) => s + e.amountInr, 0);
  const assignedDrivers = drivers.filter((d) => d.assignedVehicleId && vehicleMap.has(d.assignedVehicleId)).length;
  const dlAlertCount = drivers.filter((d) => getLicenseStatus(d.licenseExpiry).status !== 'VALID').length;
  const docExpiredCount = documents.filter((d) => d.status === 'EXPIRED').length;
  const docExpiringCount = documents.filter((d) => d.status === 'EXPIRING_SOON').length;
  const docAlertCount = docExpiredCount + docExpiringCount;
  const invalidDriverDataCount = drivers.filter((d) => !isValidIndianPhone(d.phone) || !isValidIndianDl(d.licenseNumber)).length;

  const expenseCategoryTotals = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of filteredExpenses) {
      map.set(e.category, (map.get(e.category) || 0) + e.amountInr);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [filteredExpenses]);

  const topExpenseCat = expenseCategoryTotals[0]?.[0] || '—';

  const hasActiveFilter =
    Boolean(q) ||
    (sub === 'DRIVERS' && (drvStatusFilter !== 'ALL' || drvGradeFilter !== 'ALL')) ||
    (sub === 'DOCS' && (docStatusFilter !== 'ALL' || docTypeFilter !== 'ALL')) ||
    (sub === 'EXPENSES' && (expVehicleFilter !== 'ALL' || expCategoryFilter !== 'ALL'));

  const resetFilters = () => {
    setSearch('');
    setDrvStatusFilter('ALL');
    setDrvGradeFilter('ALL');
    setDocStatusFilter('ALL');
    setDocTypeFilter('ALL');
    setExpVehicleFilter('ALL');
    setExpCategoryFilter('ALL');
  };

  const handleExportCsv = async () => {
    const stamp = dateKeyIst(0);
    if (sub === 'DRIVERS') {
      const csv = buildCsv(
        ['Name', 'Phone', 'DL Number', 'DL Expiry', 'DL Status', 'Assigned Vehicle', 'RFID', 'RAG Score', 'Grade', 'Harsh Brake', 'Overspeed'],
        filteredDrivers.map((d) => [
          d.name,
          d.phone,
          d.licenseNumber,
          d.licenseExpiry,
          getLicenseStatus(d.licenseExpiry).status,
          (d.assignedVehicleId && vehicleMap.get(d.assignedVehicleId)?.regNumber) || 'Unassigned',
          d.rfidTag || '',
          d.ragScore,
          d.safetyGrade,
          d.harshBraking,
          d.overspeedCount,
        ])
      );
      await exportTextFile(`vandetrack-drivers-${stamp}.csv`, csv);
      return;
    }
    if (sub === 'DOCS') {
      const csv = buildCsv(
        ['Vehicle', 'Doc Type', 'Doc Number', 'Issue Date', 'Expiry Date', 'Status'],
        filteredDocuments.map((d) => [d.regNumber, d.docType, d.docNumber, d.issueDate, d.expiryDate, d.status])
      );
      await exportTextFile(`vandetrack-documents-${stamp}.csv`, csv);
      return;
    }
    if (sub === 'TOLLS') {
      const csv = buildCsv(
        ['Vehicle', 'Toll Plaza', 'Highway', 'Amount INR', 'FASTag Ref', 'Passed At'],
        filteredTolls.map((t) => [t.vehicleReg, t.tollPlaza, t.highway, t.amountInr, t.fastagRef || '', t.passedAt])
      );
      await exportTextFile(`vandetrack-tolls-${stamp}.csv`, csv);
      return;
    }
    const csv = buildCsv(
      ['Vehicle', 'Category', 'Amount INR', 'Odometer km', 'Vendor', 'Notes', 'Date'],
      filteredExpenses.map((e) => [e.regNumber, e.category, e.amountInr, e.odometerKm ?? '', e.vendor || '', e.notes || '', e.spentAt])
    );
    await exportTextFile(`vandetrack-expenses-${stamp}.csv`, csv);
  };

  const renderDeleteControl = (id: string, label: string, onConfirm: () => Promise<void>) => {
    if (confirmDeleteId === id) {
      return (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            disabled={busyKey === `del-${id}`}
            onClick={() =>
              void runSafe(`del-${id}`, async () => {
                await onConfirm();
                setConfirmDeleteId(null);
              })
            }
            className="rounded-full bg-red-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
          >
            Confirm
          </button>
          <button
            type="button"
            onClick={() => setConfirmDeleteId(null)}
            className="rounded-full border border-vt-line bg-vt-card px-2 py-1 text-[10px] font-bold text-vt-muted hover:text-vt-ink"
          >
            Cancel
          </button>
        </div>
      );
    }
    return (
      <button
        type="button"
        onClick={() => setConfirmDeleteId(id)}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-transparent text-vt-muted transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:hover:border-red-900 dark:hover:bg-red-950/40"
        title={`Delete ${label}`}
        aria-label={`Delete ${label}`}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    );
  };

  const switchTab = (next: typeof sub) => {
    setSub(next);
    setFormErr('');
    setConfirmDeleteId(null);
    setSearch('');
  };

  const visibleCount =
    sub === 'DRIVERS'
      ? `${filteredDrivers.length}/${drivers.length}`
      : sub === 'DOCS'
      ? `${filteredDocuments.length}/${documents.length}`
      : sub === 'TOLLS'
      ? `${filteredTolls.length}/${tolls.length}`
      : `${filteredExpenses.length}/${expenses.length}`;

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-3 pb-24 pt-4 sm:px-5 md:pb-10">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-gradient-to-r from-[#0e7a3d] to-[#0a5c2e] px-5 py-4 text-white shadow-md">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 backdrop-blur-sm">
            <UserCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-base font-bold sm:text-lg">Drivers, Documents, Tolls &amp; Expenses</h1>
            <p className="text-[11px] text-white/80">
              R.A.G. scorecards, vehicle assignments, RC/Insurance/PUC compliance vault, FASTag logs &amp; cost ledger
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(dlAlertCount > 0 || docAlertCount > 0) && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-vt-orange px-3 py-1 text-[11px] font-bold text-white shadow-sm">
              <AlertTriangle className="h-3.5 w-3.5" /> {dlAlertCount} DL · {docAlertCount} Docs Attention
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold text-white transition hover:bg-white/25"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
        </div>
      </div>

      {/* Executive KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="vt-card flex items-center justify-between gap-2 p-3.5">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Drivers</p>
            <p className="mt-0.5 font-display text-xl font-extrabold text-vt-ink">{drivers.length}</p>
            <p className="text-[11px] text-vt-muted">
              {assignedDrivers} assigned ·{' '}
              <span className={dlAlertCount > 0 ? 'font-bold text-vt-orange' : 'text-vt-green'}>
                {dlAlertCount} DL alerts
              </span>
            </p>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-vt-greenSoft text-vt-green">
            <Users className="h-5 w-5" />
          </div>
        </div>
        <div className="vt-card flex items-center justify-between gap-2 p-3.5">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Compliance Docs</p>
            <p className="mt-0.5 font-display text-xl font-extrabold text-vt-ink">{documents.length}</p>
            <p className="text-[11px] text-vt-muted">
              <span className={docExpiredCount > 0 ? 'font-bold text-red-600' : ''}>{docExpiredCount} expired</span>
              {' · '}
              <span className={docExpiringCount > 0 ? 'font-bold text-vt-orange' : ''}>{docExpiringCount} soon</span>
            </p>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-vt-orangeSoft text-vt-orange">
            <FileWarning className="h-5 w-5" />
          </div>
        </div>
        <div className="vt-card flex items-center justify-between gap-2 p-3.5">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">FASTag Tolls</p>
            <p className="mt-0.5 font-display text-xl font-extrabold text-[#1976d2]">{formatInr(totalTolls)}</p>
            <p className="text-[11px] text-vt-muted">{tolls.length} plaza crossings</p>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#1976d2] dark:bg-blue-950/40 dark:text-blue-300">
            <ReceiptIndianRupee className="h-5 w-5" />
          </div>
        </div>
        <div className="vt-card flex items-center justify-between gap-2 p-3.5">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Fleet Expenses</p>
            <p className="mt-0.5 font-display text-xl font-extrabold text-vt-ink">{formatInr(totalExpenses)}</p>
            <p className="text-[11px] text-vt-muted">
              {expenses.length} logs · Top: {topExpenseCat}
            </p>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-vt-surface2 text-vt-ink">
            <Wallet className="h-5 w-5" />
          </div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-vt-line">
        <div className="no-scrollbar -mb-px flex gap-1 overflow-x-auto">
          {[
            { key: 'DRIVERS', label: 'Drivers', count: drivers.length, Icon: Users },
            { key: 'DOCS', label: 'Documents', count: documents.length, Icon: FileText },
            { key: 'TOLLS', label: 'Tolls', count: tolls.length, Icon: ReceiptIndianRupee },
            { key: 'EXPENSES', label: 'Expenses', count: expenses.length, Icon: Wallet },
          ].map(({ key, label, count, Icon }) => {
            const active = sub === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => switchTab(key as typeof sub)}
                className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-bold transition ${
                  active
                    ? 'border-vt-green text-vt-green'
                    : 'border-transparent text-vt-muted hover:border-vt-line hover:text-vt-ink'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${
                    active ? 'bg-vt-greenSoft text-vt-green' : 'bg-vt-surface2 text-vt-muted'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
        <div className="hidden pb-2 text-[11px] font-semibold text-vt-muted sm:block">
          Showing <span className="font-bold text-vt-ink">{visibleCount}</span> records
        </div>
      </div>

      {/* Search & Contextual Filter Bar */}
      <div className="vt-card flex flex-wrap items-center gap-2.5 p-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
          <input
            type="text"
            aria-label={`Search ${sub.toLowerCase()}`}
            placeholder={
              sub === 'DRIVERS'
                ? 'Search driver name, 10-digit phone, DL, RFID or vehicle...'
                : sub === 'DOCS'
                ? 'Search vehicle, doc type or doc number...'
                : sub === 'TOLLS'
                ? 'Search vehicle, plaza, highway or FASTag ref...'
                : 'Search vehicle, category, vendor or notes...'
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="vt-pill-input w-full py-2 pl-9 pr-8 text-xs"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-vt-muted hover:text-vt-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {sub === 'DRIVERS' && (
          <>
            <div className="w-40">
              <StyledSelect
                aria-label="Filter drivers by DL status"
                value={drvStatusFilter}
                onChange={(e) => setDrvStatusFilter(e.target.value as typeof drvStatusFilter)}
              >
                <option value="ALL">All DL Status</option>
                <option value="VALID">DL Valid</option>
                <option value="EXPIRING_SOON">Expiring (&le;30d)</option>
                <option value="EXPIRED">DL Expired</option>
              </StyledSelect>
            </div>
            <div className="w-40">
              <StyledSelect
                aria-label="Filter drivers by safety grade"
                value={drvGradeFilter}
                onChange={(e) => setDrvGradeFilter(e.target.value as typeof drvGradeFilter)}
              >
                <option value="ALL">All Grades</option>
                <option value="G">Grade G (Safe)</option>
                <option value="A">Grade A (Amber)</option>
                <option value="R">Grade R (Risk)</option>
              </StyledSelect>
            </div>
            {onAddDriver && (
              <button
                type="button"
                onClick={() => {
                  setAddDriverErr('');
                  setShowAddDriver(true);
                }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-vt-green px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#0a5c2e]"
              >
                <Plus className="h-3.5 w-3.5" /> Add Driver
              </button>
            )}
          </>
        )}

        {sub === 'DOCS' && (
          <>
            <div className="w-36">
              <StyledSelect
                aria-label="Filter documents by status"
                value={docStatusFilter}
                onChange={(e) => setDocStatusFilter(e.target.value as typeof docStatusFilter)}
              >
                <option value="ALL">All Status</option>
                <option value="VALID">Valid</option>
                <option value="EXPIRING_SOON">Expiring Soon</option>
                <option value="EXPIRED">Expired</option>
              </StyledSelect>
            </div>
            <div className="w-36">
              <StyledSelect
                aria-label="Filter documents by type"
                value={docTypeFilter}
                onChange={(e) => setDocTypeFilter(e.target.value)}
              >
                <option value="ALL">All Types</option>
                {DOC_TYPES.map((dt) => (
                  <option key={dt} value={dt}>
                    {dt}
                  </option>
                ))}
              </StyledSelect>
            </div>
          </>
        )}

        {sub === 'TOLLS' && (
          <span className="rounded-full bg-vt-greenSoft px-3 py-1.5 font-display text-xs font-bold text-vt-green">
            Filtered: {formatInr(filteredTollSum)}
          </span>
        )}

        {sub === 'EXPENSES' && (
          <>
            <div className="w-40">
              <StyledSelect
                aria-label="Filter expenses by vehicle"
                value={expVehicleFilter}
                onChange={(e) => setExpVehicleFilter(e.target.value)}
              >
                <option value="ALL">All Vehicles</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.regNumber}
                  </option>
                ))}
              </StyledSelect>
            </div>
            <div className="w-36">
              <StyledSelect
                aria-label="Filter expenses by category"
                value={expCategoryFilter}
                onChange={(e) => setExpCategoryFilter(e.target.value)}
              >
                <option value="ALL">All Categories</option>
                {EXP_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </StyledSelect>
            </div>
            <span className="rounded-full bg-vt-orangeSoft px-3 py-1.5 font-display text-xs font-bold text-[#9a4600]">
              Filtered: {formatInr(filteredExpSum)}
            </span>
          </>
        )}

        {hasActiveFilter && (
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 rounded-full border border-vt-line px-3 py-1.5 text-xs font-bold text-vt-muted hover:text-vt-ink"
          >
            <RotateCcw className="h-3 w-3" /> Reset
          </button>
        )}
      </div>

      {formErr && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
        >
          <span>{formErr}</span>
          <button type="button" onClick={() => setFormErr('')} aria-label="Dismiss error">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ---------------- DRIVERS TAB ---------------- */}
      {sub === 'DRIVERS' && (
        <div className="space-y-4">
          {invalidDriverDataCount > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                {invalidDriverDataCount} existing driver record(s) have invalid phone or DL format from before strict validation. Edit or delete them below.
              </span>
            </div>
          )}

          {onAddDriver && showAddDriver && (
            <div
              className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
              onClick={() => setShowAddDriver(false)}
            >
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setAddDriverErr('');
                  if (drvForm.name.trim().length < 2) {
                    setAddDriverErr('Driver name must be at least 2 characters.');
                    return;
                  }
                  if (!isValidIndianPhone(drvForm.phone)) {
                    setAddDriverErr('Phone number must be a valid 10-digit Indian mobile number (starting with 6–9).');
                    return;
                  }
                  if (!isValidIndianDl(drvForm.licenseNumber)) {
                    setAddDriverErr('Enter a valid Indian Driving License number (e.g. RJ14-2019-0041231).');
                    return;
                  }
                  setBusyKey('add-driver');
                  try {
                    await onAddDriver({
                      name: drvForm.name.trim(),
                      phone: drvForm.phone.trim(),
                      licenseNumber: drvForm.licenseNumber.trim().toUpperCase(),
                      licenseExpiry: drvForm.licenseExpiry,
                      rfidTag: drvForm.rfidTag.trim() || undefined,
                      assignedVehicleId: drvForm.assignedVehicleId || undefined,
                    });
                    setDrvForm({
                      name: '',
                      phone: '',
                      licenseNumber: '',
                      licenseExpiry: dateKeyIst(365),
                      rfidTag: '',
                      assignedVehicleId: '',
                    });
                    setShowAddDriver(false);
                  } catch (err) {
                    setAddDriverErr(err instanceof Error ? err.message : 'Failed to add driver');
                  } finally {
                    setBusyKey(null);
                  }
                }}
                onClick={(e) => e.stopPropagation()}
                className="vt-card max-h-[90vh] w-full max-w-2xl overflow-y-auto shadow-2xl"
              >
                <div className="flex items-center justify-between border-b border-vt-line bg-vt-surface2 px-5 py-3.5">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-vt-greenSoft text-vt-green">
                      <Plus className="h-4 w-4" />
                    </div>
                    <div>
                      <h2 className="font-display text-sm font-bold text-vt-ink">Register New Driver</h2>
                      <p className="text-[11px] text-vt-muted">10-digit Indian mobile &amp; RTO DL format enforced</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddDriver(false)}
                    aria-label="Close Add Driver dialog"
                    className="flex h-8 w-8 items-center justify-center rounded-full text-vt-muted hover:bg-vt-card hover:text-vt-ink"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3.5 p-5 sm:grid-cols-2">
                  <div>
                    <label htmlFor="drv-name" className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">
                      Driver Name *
                    </label>
                    <input
                      required
                      id="drv-name"
                      minLength={2}
                      placeholder="e.g. Rajesh Kumar"
                      value={drvForm.name}
                      onChange={(e) => setDrvForm({ ...drvForm, name: e.target.value })}
                      className="vt-pill-input w-full px-3.5 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="drv-phone" className="mb-1 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-vt-muted">
                      <span>Mobile Number *</span>
                      <span className={drvForm.phone.length === 10 ? 'text-vt-green' : ''}>
                        {drvForm.phone.length}/10
                      </span>
                    </label>
                    <div className="flex items-center overflow-hidden rounded-full border border-vt-line bg-vt-card focus-within:border-vt-green focus-within:ring-2 focus-within:ring-vt-green/15">
                      <span className="border-r border-vt-line bg-vt-surface2 px-2.5 py-2 text-xs font-bold text-vt-muted">
                        +91
                      </span>
                      <input
                        required
                        id="drv-phone"
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        placeholder="9876543210"
                        value={drvForm.phone}
                        onChange={(e) => setDrvForm({ ...drvForm, phone: sanitizePhoneInput(e.target.value) })}
                        className="w-full bg-transparent px-3 py-2 font-mono text-xs text-vt-ink outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="drv-dl" className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">
                      Driving License # *
                    </label>
                    <input
                      required
                      id="drv-dl"
                      placeholder="e.g. RJ14-2019-0041231"
                      value={drvForm.licenseNumber}
                      onChange={(e) => setDrvForm({ ...drvForm, licenseNumber: e.target.value.toUpperCase() })}
                      className="vt-pill-input w-full px-3.5 py-2 font-mono text-xs uppercase"
                    />
                  </div>
                  <div>
                    <label htmlFor="drv-expiry" className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">
                      License Expiry Date *
                    </label>
                    <input
                      required
                      id="drv-expiry"
                      type="date"
                      value={drvForm.licenseExpiry}
                      onChange={(e) => setDrvForm({ ...drvForm, licenseExpiry: e.target.value })}
                      className="vt-pill-input w-full px-3.5 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="drv-rfid" className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">
                      RFID Tag (Optional)
                    </label>
                    <input
                      id="drv-rfid"
                      placeholder="e.g. RF-9907"
                      value={drvForm.rfidTag}
                      onChange={(e) => setDrvForm({ ...drvForm, rfidTag: e.target.value.toUpperCase() })}
                      className="vt-pill-input w-full px-3.5 py-2 font-mono text-xs uppercase"
                    />
                  </div>
                  <div>
                    <label htmlFor="drv-vehicle" className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">
                      Assign Vehicle
                    </label>
                    <StyledSelect
                      id="drv-vehicle"
                      value={drvForm.assignedVehicleId}
                      onChange={(e) => setDrvForm({ ...drvForm, assignedVehicleId: e.target.value })}
                    >
                      <option value="">Unassigned</option>
                      {vehicles.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.regNumber} · {v.alias}
                        </option>
                      ))}
                    </StyledSelect>
                  </div>
                </div>

                {addDriverErr && (
                  <div
                    role="alert"
                    className="mx-5 mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                  >
                    {addDriverErr}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-vt-line bg-vt-surface2/50 px-5 py-3">
                  <button
                    type="button"
                    onClick={() => setShowAddDriver(false)}
                    className="rounded-full border border-vt-line bg-vt-card px-4 py-2 text-xs font-bold text-vt-muted hover:text-vt-ink"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busyKey === 'add-driver'}
                    className="inline-flex items-center gap-1.5 rounded-full bg-vt-green px-5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#0a5c2e] disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" /> {busyKey === 'add-driver' ? 'Saving...' : 'Save Driver'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {filteredDrivers.length === 0 ? (
            <div className="vt-card p-10 text-center text-xs text-vt-muted">
              {drivers.length === 0
                ? 'No drivers added yet. Click "+ Add Driver" to register your first driver.'
                : 'No drivers match your current search or filter.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filteredDrivers.map((d) => {
                const isEditing = editDriverId === d.id;
                const assignedVeh = d.assignedVehicleId ? vehicleMap.get(d.assignedVehicleId) : undefined;
                const ls = getLicenseStatus(d.licenseExpiry);
                const phoneValid = isValidIndianPhone(d.phone);
                const dlValid = isValidIndianDl(d.licenseNumber);
                const accentBorder =
                  ls.status === 'EXPIRED' || d.safetyGrade === 'R'
                    ? 'border-l-4 border-l-red-500'
                    : ls.status === 'EXPIRING_SOON' || d.safetyGrade === 'A'
                    ? 'border-l-4 border-l-vt-orange'
                    : 'border-l-4 border-l-vt-green';
                const avatarStyle =
                  d.safetyGrade === 'G'
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : d.safetyGrade === 'A'
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                    : 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300';
                const dlBadgeStyle =
                  ls.status === 'EXPIRED'
                    ? 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                    : ls.status === 'EXPIRING_SOON'
                    ? 'bg-vt-orangeSoft text-[#9a4600] dark:bg-amber-950/50 dark:text-amber-300'
                    : 'bg-vt-surface2 text-vt-muted';

                if (isEditing && onUpdateDriver) {
                  return (
                    <form
                      key={d.id}
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!isValidIndianPhone(editDriverForm.phone)) {
                          setFormErr('Phone number must be a valid 10-digit Indian mobile number (starting with 6–9).');
                          return;
                        }
                        if (!isValidIndianDl(editDriverForm.licenseNumber)) {
                          setFormErr('Enter a valid Indian Driving License number (e.g. RJ14-2019-0041231).');
                          return;
                        }
                        void runSafe(`upd-${d.id}`, async () => {
                          await onUpdateDriver(d.id, {
                            name: editDriverForm.name.trim(),
                            phone: editDriverForm.phone.trim(),
                            licenseNumber: editDriverForm.licenseNumber.trim().toUpperCase(),
                            licenseExpiry: editDriverForm.licenseExpiry,
                            rfidTag: editDriverForm.rfidTag.trim(),
                            assignedVehicleId: editDriverForm.assignedVehicleId || null,
                          });
                          setEditDriverId(null);
                        });
                      }}
                      className="vt-card space-y-3 border-2 border-vt-green p-4"
                    >
                      <div className="text-xs font-bold text-vt-green">Editing Driver: {d.name}</div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase text-vt-muted">Name *</label>
                          <input
                            required
                            aria-label="Edit driver name"
                            value={editDriverForm.name}
                            onChange={(e) => setEditDriverForm({ ...editDriverForm, name: e.target.value })}
                            className="vt-pill-input w-full px-3 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 flex justify-between text-[10px] font-bold uppercase text-vt-muted">
                            <span>Mobile (10 digits) *</span>
                            <span>{editDriverForm.phone.length}/10</span>
                          </label>
                          <div className="flex items-center overflow-hidden rounded-full border border-vt-line bg-vt-card focus-within:border-vt-green">
                            <span className="border-r border-vt-line bg-vt-surface2 px-2 py-1.5 text-[11px] font-bold text-vt-muted">+91</span>
                            <input
                              required
                              type="tel"
                              inputMode="numeric"
                              maxLength={10}
                              aria-label="Edit driver phone"
                              value={editDriverForm.phone}
                              onChange={(e) => setEditDriverForm({ ...editDriverForm, phone: sanitizePhoneInput(e.target.value) })}
                              className="w-full bg-transparent px-2.5 py-1.5 font-mono text-xs text-vt-ink outline-none"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase text-vt-muted">DL Number *</label>
                          <input
                            required
                            aria-label="Edit license number"
                            value={editDriverForm.licenseNumber}
                            onChange={(e) => setEditDriverForm({ ...editDriverForm, licenseNumber: e.target.value.toUpperCase() })}
                            className="vt-pill-input w-full px-3 py-1.5 font-mono text-xs uppercase"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase text-vt-muted">DL Expiry *</label>
                          <input
                            required
                            type="date"
                            aria-label="Edit license expiry"
                            value={editDriverForm.licenseExpiry}
                            onChange={(e) => setEditDriverForm({ ...editDriverForm, licenseExpiry: e.target.value })}
                            className="vt-pill-input w-full px-3 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase text-vt-muted">RFID Tag</label>
                          <input
                            aria-label="Edit RFID tag"
                            value={editDriverForm.rfidTag}
                            onChange={(e) => setEditDriverForm({ ...editDriverForm, rfidTag: e.target.value.toUpperCase() })}
                            className="vt-pill-input w-full px-3 py-1.5 font-mono text-xs uppercase"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase text-vt-muted">Assigned Vehicle</label>
                          <StyledSelect
                            aria-label="Edit assigned vehicle"
                            value={editDriverForm.assignedVehicleId}
                            onChange={(e) => setEditDriverForm({ ...editDriverForm, assignedVehicleId: e.target.value })}
                          >
                            <option value="">Unassigned</option>
                            {vehicles.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.regNumber}
                              </option>
                            ))}
                          </StyledSelect>
                        </div>
                      </div>
                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setEditDriverId(null)}
                          className="rounded-full border border-vt-line px-3.5 py-1.5 text-xs font-bold text-vt-muted"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={busyKey === `upd-${d.id}`}
                          className="inline-flex items-center gap-1 rounded-full bg-vt-green px-4 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" /> Save Changes
                        </button>
                      </div>
                    </form>
                  );
                }

                return (
                  <div key={d.id} className={`vt-card overflow-hidden transition hover:shadow-md ${accentBorder}`}>
                    <div className="flex items-start justify-between gap-3 p-4">
                      <div className="flex min-w-0 items-start gap-3">
                        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-display text-xs font-extrabold ${avatarStyle}`}>
                          {getInitials(d.name)}
                        </div>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-sm font-bold text-vt-ink">{d.name}</span>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${avatarStyle}`}>
                              R.A.G. {d.safetyGrade} · {d.ragScore}
                            </span>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${dlBadgeStyle}`}>
                              {ls.status === 'EXPIRED'
                                ? 'DL EXPIRED'
                                : ls.status === 'EXPIRING_SOON'
                                ? `DL ${ls.daysLeft}d left`
                                : 'DL VALID'}
                            </span>
                            {(!phoneValid || !dlValid) && (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                {!phoneValid && !dlValid ? 'Invalid Phone & DL' : !phoneValid ? 'Invalid Phone' : 'Invalid DL'}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-vt-muted">
                            <span className={`font-mono font-semibold ${phoneValid ? 'text-vt-ink' : 'text-amber-700 dark:text-amber-300'}`}>
                              {formatPhoneDisplay(d.phone)}
                            </span>
                            <span>
                              DL: <span className={`font-mono ${dlValid ? '' : 'text-amber-700 dark:text-amber-300'}`}>{d.licenseNumber}</span>
                            </span>
                            <span>Exp: {formatDateShort(d.licenseExpiry)}</span>
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onCall(d.name, d.phone)}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-vt-greenSoft text-vt-green transition hover:bg-vt-green hover:text-white"
                          title={`Call ${d.name} (${formatPhoneDisplay(d.phone)})`}
                          aria-label={`Call ${d.name}`}
                        >
                          <Phone className="h-3.5 w-3.5" />
                        </button>
                        {onUpdateDriver && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditDriverId(d.id);
                              setEditDriverForm({
                                name: d.name,
                                phone: sanitizePhoneInput(d.phone),
                                licenseNumber: d.licenseNumber,
                                licenseExpiry: d.licenseExpiry,
                                rfidTag: d.rfidTag || '',
                                assignedVehicleId: d.assignedVehicleId || '',
                              });
                            }}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-transparent text-vt-muted transition hover:border-vt-line hover:bg-vt-surface2 hover:text-vt-ink"
                            title={`Edit ${d.name}`}
                            aria-label={`Edit ${d.name}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {onDeleteDriver && renderDeleteControl(d.id, d.name, () => onDeleteDriver(d.id))}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-vt-line/70 bg-vt-surface2/50 px-4 py-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2 font-semibold">
                        <span className="inline-flex items-center gap-1 rounded-md bg-vt-card px-2 py-0.5 text-vt-ink shadow-xs ring-1 ring-vt-line">
                          <Car className="h-3 w-3 text-vt-green" />
                          {assignedVeh ? assignedVeh.regNumber : 'Unassigned'}
                        </span>
                        <span className="text-vt-muted">
                          RFID: <span className="font-mono text-vt-ink">{d.rfidTag || '—'}</span>
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[10px] font-bold">
                        <span className={d.harshBraking > 3 ? 'text-red-600' : 'text-vt-muted'}>
                          Harsh: {d.harshBraking}
                        </span>
                        <span className={d.rapidAccel > 3 ? 'text-amber-700 dark:text-amber-400' : 'text-vt-muted'}>
                          Accel: {d.rapidAccel}
                        </span>
                        <span className={d.overspeedCount > 3 ? 'text-red-600' : 'text-vt-muted'}>
                          Overspeed: {d.overspeedCount}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ---------------- DOCUMENTS TAB ---------------- */}
      {sub === 'DOCS' && (
        <div className="space-y-4">
          {onAddDocument && vehicles.length > 0 && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (docForm.expiryDate < docForm.issueDate) {
                  setFormErr('Expiry date cannot be earlier than issue date.');
                  return;
                }
                void runSafe('add-doc', async () => {
                  await onAddDocument({
                    ...docForm,
                    vehicleId: effectiveDocVehId,
                    docNumber: docForm.docNumber.trim().toUpperCase(),
                  });
                  setDocForm({ ...docForm, docNumber: '' });
                });
              }}
              className="vt-card overflow-hidden"
            >
              <div className="flex items-center gap-2 border-b border-vt-line bg-vt-surface2 px-4 py-2.5 text-xs font-bold text-vt-ink">
                <Plus className="h-3.5 w-3.5 text-vt-green" /> Add Vehicle Compliance Document
              </div>
              <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Vehicle *</label>
                  <StyledSelect
                    aria-label="Document Vehicle"
                    value={effectiveDocVehId}
                    onChange={(e) => setDocForm({ ...docForm, vehicleId: e.target.value })}
                  >
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.regNumber}
                      </option>
                    ))}
                  </StyledSelect>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Doc Type *</label>
                  <StyledSelect
                    aria-label="Document Type"
                    value={docForm.docType}
                    onChange={(e) => setDocForm({ ...docForm, docType: e.target.value })}
                  >
                    {DOC_TYPES.map((dt) => (
                      <option key={dt} value={dt}>
                        {dt}
                      </option>
                    ))}
                  </StyledSelect>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Document # *</label>
                  <input
                    required
                    aria-label="Document Number"
                    placeholder="e.g. INS-2026-001"
                    value={docForm.docNumber}
                    onChange={(e) => setDocForm({ ...docForm, docNumber: e.target.value.toUpperCase() })}
                    className="vt-pill-input w-full px-3.5 py-2 font-mono text-xs uppercase"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Issue Date *</label>
                  <input
                    required
                    type="date"
                    aria-label="Issue Date"
                    value={docForm.issueDate}
                    onChange={(e) => setDocForm({ ...docForm, issueDate: e.target.value })}
                    className="vt-pill-input w-full px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Expiry Date *</label>
                  <input
                    required
                    type="date"
                    aria-label="Expiry Date"
                    value={docForm.expiryDate}
                    onChange={(e) => setDocForm({ ...docForm, expiryDate: e.target.value })}
                    className="vt-pill-input w-full px-3 py-2 text-xs"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={busyKey === 'add-doc'}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-vt-green px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#0a5c2e] disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Doc
                  </button>
                </div>
              </div>
            </form>
          )}
          <div className="vt-card overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="border-b border-vt-line bg-vt-surface2 text-[10px] font-bold uppercase tracking-wider text-vt-muted">
                <tr>
                  <th className="px-4 py-3">Vehicle</th>
                  <th className="px-4 py-3">Document</th>
                  <th className="px-4 py-3">Doc #</th>
                  <th className="px-4 py-3">Issue</th>
                  <th className="px-4 py-3">Expiry</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-vt-line">
                {filteredDocuments.map((doc) => {
                  const isEditing = editDocId === doc.id;
                  if (isEditing && onUpdateDocument) {
                    return (
                      <tr key={doc.id} className="bg-vt-surface2/60">
                        <td className="px-2 py-2">
                          <StyledSelect
                            aria-label="Edit document vehicle"
                            value={editDocForm.vehicleId}
                            onChange={(e) => setEditDocForm({ ...editDocForm, vehicleId: e.target.value })}
                          >
                            {vehicles.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.regNumber}
                              </option>
                            ))}
                          </StyledSelect>
                        </td>
                        <td className="px-2 py-2">
                          <StyledSelect
                            aria-label="Edit document type"
                            value={editDocForm.docType}
                            onChange={(e) => setEditDocForm({ ...editDocForm, docType: e.target.value })}
                          >
                            {DOC_TYPES.map((dt) => (
                              <option key={dt} value={dt}>
                                {dt}
                              </option>
                            ))}
                          </StyledSelect>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            aria-label="Edit document number"
                            value={editDocForm.docNumber}
                            onChange={(e) => setEditDocForm({ ...editDocForm, docNumber: e.target.value.toUpperCase() })}
                            className="vt-pill-input w-full px-2.5 py-1.5 font-mono text-xs uppercase"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="date"
                            aria-label="Edit issue date"
                            value={editDocForm.issueDate}
                            onChange={(e) => setEditDocForm({ ...editDocForm, issueDate: e.target.value })}
                            className="vt-pill-input w-full px-2 py-1.5 text-xs"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="date"
                            aria-label="Edit expiry date"
                            value={editDocForm.expiryDate}
                            onChange={(e) => setEditDocForm({ ...editDocForm, expiryDate: e.target.value })}
                            className="vt-pill-input w-full px-2 py-1.5 text-xs"
                          />
                        </td>
                        <td colSpan={2} className="px-2 py-2 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busyKey === `upd-${doc.id}`}
                              onClick={() => {
                                if (editDocForm.expiryDate < editDocForm.issueDate) {
                                  setFormErr('Expiry date cannot be earlier than issue date.');
                                  return;
                                }
                                void runSafe(`upd-${doc.id}`, async () => {
                                  await onUpdateDocument(doc.id, editDocForm);
                                  setEditDocId(null);
                                });
                              }}
                              className="rounded-full bg-vt-green px-3 py-1 text-[10px] font-bold text-white"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditDocId(null)}
                              className="rounded-full border border-vt-line bg-vt-card px-2.5 py-1 text-[10px] font-bold text-vt-muted"
                            >
                              Cancel
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={doc.id} className="transition hover:bg-vt-surface2/50">
                      <td className="px-4 py-3 font-bold text-vt-ink">{doc.regNumber}</td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <FileWarning className="h-3.5 w-3.5 text-vt-orange" /> {doc.docType}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-vt-ink">{doc.docNumber}</td>
                      <td className="px-4 py-3 text-vt-muted">{formatDateShort(doc.issueDate)}</td>
                      <td className="px-4 py-3 font-medium text-vt-ink">{formatDateShort(doc.expiryDate)}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                            doc.status === 'VALID'
                              ? 'bg-vt-greenSoft text-vt-green'
                              : doc.status === 'EXPIRING_SOON'
                              ? 'bg-vt-orangeSoft text-[#9a4600]'
                              : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {doc.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {onUpdateDocument && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditDocId(doc.id);
                                setEditDocForm({
                                  vehicleId: doc.vehicleId,
                                  docType: doc.docType,
                                  docNumber: doc.docNumber,
                                  issueDate: doc.issueDate,
                                  expiryDate: doc.expiryDate,
                                });
                              }}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-vt-muted hover:bg-vt-surface2 hover:text-vt-ink"
                              title="Edit Document"
                              aria-label={`Edit ${doc.docType} for ${doc.regNumber}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {onDeleteDocument &&
                            renderDeleteControl(doc.id, `${doc.docType} ${doc.docNumber}`, () => onDeleteDocument(doc.id))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredDocuments.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-vt-muted">
                      {documents.length === 0
                        ? 'No vehicle documents uploaded yet.'
                        : 'No documents match your current search or filter.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------------- TOLLS TAB ---------------- */}
      {sub === 'TOLLS' && (
        <div className="space-y-4">
          {onAddToll && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const regVal = (tollForm.vehicleReg || vehicles[0]?.regNumber || '').trim().toUpperCase();
                if (!isValidIndianReg(regVal)) {
                  setFormErr('Enter a valid Indian vehicle registration number (e.g. RJ14 VT 1001).');
                  return;
                }
                if (!(Number(tollForm.amountInr) > 0)) {
                  setFormErr('Toll amount must be greater than ₹0.');
                  return;
                }
                void runSafe('add-toll', async () => {
                  await onAddToll({
                    vehicleReg: regVal,
                    tollPlaza: tollForm.tollPlaza.trim(),
                    highway: tollForm.highway.trim(),
                    amountInr: Number(tollForm.amountInr),
                    fastagRef: tollForm.fastagRef.trim() || undefined,
                  });
                  setTollForm({ ...tollForm, tollPlaza: '', fastagRef: '' });
                });
              }}
              className="vt-card overflow-hidden"
            >
              <div className="flex items-center gap-2 border-b border-vt-line bg-vt-surface2 px-4 py-2.5 text-xs font-bold text-vt-ink">
                <Plus className="h-3.5 w-3.5 text-vt-green" /> Log FASTag Toll Crossing
              </div>
              <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Vehicle Reg *</label>
                  <input
                    required
                    list="vt-toll-vehicles"
                    aria-label="Vehicle Registration"
                    placeholder="RJ14 VT 1001"
                    value={tollForm.vehicleReg}
                    onChange={(e) => setTollForm({ ...tollForm, vehicleReg: e.target.value.toUpperCase() })}
                    className="vt-pill-input w-full px-3.5 py-2 text-xs uppercase"
                  />
                  <datalist id="vt-toll-vehicles">
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.regNumber} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Toll Plaza *</label>
                  <input
                    required
                    aria-label="Toll Plaza"
                    placeholder="e.g. Shahjahanpur Plaza"
                    value={tollForm.tollPlaza}
                    onChange={(e) => setTollForm({ ...tollForm, tollPlaza: e.target.value })}
                    className="vt-pill-input w-full px-3.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Highway *</label>
                  <input
                    required
                    aria-label="Highway"
                    placeholder="NH-48"
                    value={tollForm.highway}
                    onChange={(e) => setTollForm({ ...tollForm, highway: e.target.value })}
                    className="vt-pill-input w-full px-3.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Amount (₹) *</label>
                  <input
                    required
                    type="number"
                    min={1}
                    max={50000}
                    aria-label="Toll Amount INR"
                    value={tollForm.amountInr}
                    onChange={(e) => setTollForm({ ...tollForm, amountInr: Number(e.target.value) })}
                    className="vt-pill-input w-full px-3.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">FASTag Ref</label>
                  <input
                    aria-label="FASTag Reference"
                    placeholder="Optional"
                    value={tollForm.fastagRef}
                    onChange={(e) => setTollForm({ ...tollForm, fastagRef: e.target.value.toUpperCase() })}
                    className="vt-pill-input w-full px-3.5 py-2 font-mono text-xs uppercase"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={busyKey === 'add-toll'}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-vt-green px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#0a5c2e] disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Toll
                  </button>
                </div>
              </div>
            </form>
          )}
          <div className="vt-card overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="border-b border-vt-line bg-vt-surface2 text-[10px] font-bold uppercase tracking-wider text-vt-muted">
                <tr>
                  <th className="px-4 py-3">Vehicle</th>
                  <th className="px-4 py-3">Toll Plaza</th>
                  <th className="px-4 py-3">Highway</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3">FASTag Ref</th>
                  <th className="px-4 py-3">Time (IST)</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-vt-line">
                {filteredTolls.map((t) => {
                  const isEditing = editTollId === t.id;
                  if (isEditing && onUpdateToll) {
                    return (
                      <tr key={t.id} className="bg-vt-surface2/60">
                        <td className="px-2 py-2">
                          <input
                            aria-label="Edit toll vehicle"
                            list="vt-toll-vehicles"
                            value={editTollForm.vehicleReg}
                            onChange={(e) => setEditTollForm({ ...editTollForm, vehicleReg: e.target.value.toUpperCase() })}
                            className="vt-pill-input w-full px-2.5 py-1.5 text-xs uppercase"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            aria-label="Edit toll plaza"
                            value={editTollForm.tollPlaza}
                            onChange={(e) => setEditTollForm({ ...editTollForm, tollPlaza: e.target.value })}
                            className="vt-pill-input w-full px-2.5 py-1.5 text-xs"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            aria-label="Edit highway"
                            value={editTollForm.highway}
                            onChange={(e) => setEditTollForm({ ...editTollForm, highway: e.target.value })}
                            className="vt-pill-input w-full px-2.5 py-1.5 text-xs"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={1}
                            max={50000}
                            aria-label="Edit toll amount"
                            value={editTollForm.amountInr}
                            onChange={(e) => setEditTollForm({ ...editTollForm, amountInr: Number(e.target.value) })}
                            className="vt-pill-input w-24 px-2.5 py-1.5 text-xs"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            aria-label="Edit FASTag ref"
                            value={editTollForm.fastagRef}
                            onChange={(e) => setEditTollForm({ ...editTollForm, fastagRef: e.target.value.toUpperCase() })}
                            className="vt-pill-input w-full px-2.5 py-1.5 font-mono text-xs uppercase"
                          />
                        </td>
                        <td colSpan={2} className="px-2 py-2 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busyKey === `upd-${t.id}`}
                              onClick={() => {
                                if (!isValidIndianReg(editTollForm.vehicleReg)) {
                                  setFormErr('Enter a valid Indian vehicle registration number.');
                                  return;
                                }
                                void runSafe(`upd-${t.id}`, async () => {
                                  await onUpdateToll(t.id, {
                                    vehicleReg: editTollForm.vehicleReg.trim().toUpperCase(),
                                    tollPlaza: editTollForm.tollPlaza.trim(),
                                    highway: editTollForm.highway.trim(),
                                    amountInr: Number(editTollForm.amountInr),
                                    ...(editTollForm.fastagRef.trim().length >= 3
                                      ? { fastagRef: editTollForm.fastagRef.trim().toUpperCase() }
                                      : {}),
                                  });
                                  setEditTollId(null);
                                });
                              }}
                              className="rounded-full bg-vt-green px-3 py-1 text-[10px] font-bold text-white"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditTollId(null)}
                              className="rounded-full border border-vt-line bg-vt-card px-2.5 py-1 text-[10px] font-bold text-vt-muted"
                            >
                              Cancel
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={t.id} className="transition hover:bg-vt-surface2/50">
                      <td className="px-4 py-3 font-bold text-vt-ink">{t.vehicleReg}</td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <ReceiptIndianRupee className="h-3.5 w-3.5 text-vt-green" /> {t.tollPlaza}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-vt-muted">{t.highway}</td>
                      <td className="px-4 py-3 text-right font-display font-bold text-[#1976d2]">{formatInr(t.amountInr)}</td>
                      <td className="px-4 py-3 font-mono text-vt-muted">{t.fastagRef || '—'}</td>
                      <td className="px-4 py-3 text-vt-muted">{formatTimeIst(t.passedAt)}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {onUpdateToll && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditTollId(t.id);
                                setEditTollForm({
                                  vehicleReg: t.vehicleReg,
                                  tollPlaza: t.tollPlaza,
                                  highway: t.highway,
                                  amountInr: t.amountInr,
                                  fastagRef: t.fastagRef || '',
                                });
                              }}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-vt-muted hover:bg-vt-surface2 hover:text-vt-ink"
                              title="Edit Toll"
                              aria-label={`Edit toll ${t.tollPlaza}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {onDeleteToll && renderDeleteControl(t.id, t.tollPlaza, () => onDeleteToll(t.id))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredTolls.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-vt-muted">
                      {tolls.length === 0
                        ? 'No FASTag toll transactions recorded yet.'
                        : 'No toll records match your current search.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------------- EXPENSES TAB ---------------- */}
      {sub === 'EXPENSES' && (
        <div className="space-y-4">
          {onAddExpense && vehicles.length > 0 && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!(Number(expForm.amountInr) > 0)) {
                  setFormErr('Expense amount must be greater than ₹0.');
                  return;
                }
                void runSafe('add-exp', async () => {
                  await onAddExpense({
                    vehicleId: effectiveExpVehId,
                    category: expForm.category,
                    amountInr: Number(expForm.amountInr),
                    odometerKm: expForm.odometerKm !== '' ? Number(expForm.odometerKm) : undefined,
                    spentAt: expForm.spentAt || dateKeyIst(0),
                    vendor: expForm.vendor.trim() || undefined,
                    notes: expForm.notes.trim() || undefined,
                  });
                  setExpForm({ ...expForm, odometerKm: '', vendor: '', notes: '' });
                });
              }}
              className="vt-card overflow-hidden"
            >
              <div className="flex items-center gap-2 border-b border-vt-line bg-vt-surface2 px-4 py-2.5 text-xs font-bold text-vt-ink">
                <Wallet className="h-3.5 w-3.5 text-vt-orange" /> Log Vehicle Expense
              </div>
              <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Vehicle *</label>
                  <StyledSelect
                    aria-label="Expense Vehicle"
                    value={effectiveExpVehId}
                    onChange={(e) => setExpForm({ ...expForm, vehicleId: e.target.value })}
                  >
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.regNumber}
                      </option>
                    ))}
                  </StyledSelect>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Category *</label>
                  <StyledSelect
                    aria-label="Expense Category"
                    value={expForm.category}
                    onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
                  >
                    {EXP_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </StyledSelect>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Amount (₹) *</label>
                  <input
                    required
                    type="number"
                    min={1}
                    max={5000000}
                    aria-label="Expense Amount INR"
                    value={expForm.amountInr}
                    onChange={(e) => setExpForm({ ...expForm, amountInr: Number(e.target.value) })}
                    className="vt-pill-input w-full px-3.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Date *</label>
                  <input
                    required
                    type="date"
                    aria-label="Expense Date"
                    value={expForm.spentAt}
                    onChange={(e) => setExpForm({ ...expForm, spentAt: e.target.value })}
                    className="vt-pill-input w-full px-3.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Odometer (km)</label>
                  <input
                    type="number"
                    min={0}
                    max={2000000}
                    aria-label="Odometer km"
                    placeholder="Optional"
                    value={expForm.odometerKm}
                    onChange={(e) => setExpForm({ ...expForm, odometerKm: e.target.value })}
                    className="vt-pill-input w-full px-3.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Vendor / Station</label>
                  <input
                    aria-label="Vendor or Station"
                    placeholder="e.g. IndianOil NH-48"
                    value={expForm.vendor}
                    onChange={(e) => setExpForm({ ...expForm, vendor: e.target.value })}
                    className="vt-pill-input w-full px-3.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-vt-muted">Notes</label>
                  <input
                    aria-label="Expense Notes"
                    placeholder="Bill #, litres, etc."
                    value={expForm.notes}
                    onChange={(e) => setExpForm({ ...expForm, notes: e.target.value })}
                    className="vt-pill-input w-full px-3.5 py-2 text-xs"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={busyKey === 'add-exp'}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-vt-orange px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#d9660a] disabled:opacity-50"
                  >
                    <Wallet className="h-3.5 w-3.5" /> Log Expense
                  </button>
                </div>
              </div>
            </form>
          )}

          {expenseCategoryTotals.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {expenseCategoryTotals.map(([cat, sum]) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setExpCategoryFilter(expCategoryFilter === cat ? 'ALL' : cat)}
                  className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                    expCategoryFilter === cat
                      ? 'bg-vt-orange text-white'
                      : 'border border-vt-line bg-vt-card text-vt-ink hover:border-vt-orange'
                  }`}
                >
                  {cat}: {formatInr(sum)}
                </button>
              ))}
            </div>
          )}

          <div className="vt-card overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="border-b border-vt-line bg-vt-surface2 text-[10px] font-bold uppercase tracking-wider text-vt-muted">
                <tr>
                  <th className="px-4 py-3">Vehicle</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3 text-right">ODO</th>
                  <th className="px-4 py-3">Vendor</th>
                  <th className="px-4 py-3">Notes</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-vt-line">
                {filteredExpenses.map((exp) => {
                  const isEditing = editExpId === exp.id;
                  if (isEditing && onUpdateExpense) {
                    return (
                      <tr key={exp.id} className="bg-vt-surface2/60">
                        <td className="px-2 py-2">
                          <StyledSelect
                            aria-label="Edit expense vehicle"
                            value={editExpForm.vehicleId}
                            onChange={(e) => setEditExpForm({ ...editExpForm, vehicleId: e.target.value })}
                          >
                            {vehicles.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.regNumber}
                              </option>
                            ))}
                          </StyledSelect>
                        </td>
                        <td className="px-2 py-2">
                          <StyledSelect
                            aria-label="Edit expense category"
                            value={editExpForm.category}
                            onChange={(e) => setEditExpForm({ ...editExpForm, category: e.target.value })}
                          >
                            {EXP_CATEGORIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </StyledSelect>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={1}
                            aria-label="Edit expense amount"
                            value={editExpForm.amountInr}
                            onChange={(e) => setEditExpForm({ ...editExpForm, amountInr: Number(e.target.value) })}
                            className="vt-pill-input w-24 px-2 py-1.5 text-xs"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            aria-label="Edit odometer"
                            value={editExpForm.odometerKm}
                            onChange={(e) => setEditExpForm({ ...editExpForm, odometerKm: e.target.value })}
                            className="vt-pill-input w-20 px-2 py-1.5 text-xs"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            aria-label="Edit vendor"
                            value={editExpForm.vendor}
                            onChange={(e) => setEditExpForm({ ...editExpForm, vendor: e.target.value })}
                            className="vt-pill-input w-full px-2 py-1.5 text-xs"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            aria-label="Edit notes"
                            value={editExpForm.notes}
                            onChange={(e) => setEditExpForm({ ...editExpForm, notes: e.target.value })}
                            className="vt-pill-input w-full px-2 py-1.5 text-xs"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="date"
                            aria-label="Edit expense date"
                            value={editExpForm.spentAt}
                            onChange={(e) => setEditExpForm({ ...editExpForm, spentAt: e.target.value })}
                            className="vt-pill-input w-full px-2 py-1.5 text-xs"
                          />
                        </td>
                        <td className="px-2 py-2 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busyKey === `upd-${exp.id}`}
                              onClick={() =>
                                void runSafe(`upd-${exp.id}`, async () => {
                                  await onUpdateExpense(exp.id, {
                                    vehicleId: editExpForm.vehicleId,
                                    category: editExpForm.category,
                                    amountInr: Number(editExpForm.amountInr),
                                    odometerKm: editExpForm.odometerKm !== '' ? Number(editExpForm.odometerKm) : null,
                                    vendor: editExpForm.vendor.trim(),
                                    notes: editExpForm.notes.trim(),
                                    spentAt: editExpForm.spentAt,
                                  });
                                  setEditExpId(null);
                                })
                              }
                              className="rounded-full bg-vt-green px-3 py-1 text-[10px] font-bold text-white"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditExpId(null)}
                              className="rounded-full border border-vt-line bg-vt-card px-2.5 py-1 text-[10px] font-bold text-vt-muted"
                            >
                              Cancel
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={exp.id} className="transition hover:bg-vt-surface2/50">
                      <td className="px-4 py-3 font-bold text-vt-ink">{exp.regNumber}</td>
                      <td className="px-4 py-3">
                        <span className="rounded-full bg-vt-orangeSoft px-2.5 py-0.5 text-[10px] font-bold text-[#9a4600]">
                          {exp.category}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-display font-bold text-[#1976d2]">{formatInr(exp.amountInr)}</td>
                      <td className="px-4 py-3 text-right text-vt-muted">
                        {exp.odometerKm != null ? `${exp.odometerKm.toLocaleString('en-IN')} km` : '—'}
                      </td>
                      <td className="px-4 py-3 text-vt-ink">{exp.vendor || '—'}</td>
                      <td className="px-4 py-3 text-vt-muted">{exp.notes || '—'}</td>
                      <td className="px-4 py-3 text-vt-muted">{formatDateShort(exp.spentAt)}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {onUpdateExpense && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditExpId(exp.id);
                                setEditExpForm({
                                  vehicleId: exp.vehicleId,
                                  category: exp.category,
                                  amountInr: exp.amountInr,
                                  odometerKm: exp.odometerKm != null ? String(exp.odometerKm) : '',
                                  spentAt: exp.spentAt,
                                  vendor: exp.vendor || '',
                                  notes: exp.notes || '',
                                });
                              }}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-vt-muted hover:bg-vt-surface2 hover:text-vt-ink"
                              title="Edit Expense"
                              aria-label={`Edit ${exp.category} expense for ${exp.regNumber}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {onDeleteExpense &&
                            renderDeleteControl(exp.id, `${exp.category} expense`, () => onDeleteExpense(exp.id))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredExpenses.length === 0 && (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-vt-muted">
                      {expenses.length === 0
                        ? 'No vehicle expenses logged yet.'
                        : 'No expenses match your current search or filter.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
