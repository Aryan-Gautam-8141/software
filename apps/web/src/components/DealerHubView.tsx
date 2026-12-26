'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Coins,
  Copy,
  Database,
  Globe,
  Megaphone,
  Palette,
  PhoneCall,
  Printer,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  TicketCheck,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import {
  isValidIndianPhone,
  isValidIndianReg,
  isValidRtoCode,
  sanitizePhoneInput,
} from '@/lib/validation';
import type {
  Announcement,
  CallLog,
  CoinTransaction,
  EnquiryLead,
  FitmentCertificate,
  Invoice,
  JobSheet,
  RoleDefinition,
  SupportTicket,
  Tenant,
} from '@/lib/types';
import { formatAgo, formatInr } from '@/lib/format';

interface DealerHubViewProps {
  tenants: Tenant[];
  coinTransactions: CoinTransaction[];
  invoices: Invoice[];
  jobSheets: JobSheet[];
  fitmentCertificates: FitmentCertificate[];
  enquiries: EnquiryLead[];
  tickets: SupportTicket[];
  callLogs: CallLog[];
  announcements: Announcement[];
  roles: RoleDefinition[];
  onTransferCoins: (toTenantId: string, amount: number, note: string) => Promise<void>;
  onCreateInvoice: (payload: {
    tenantName: string;
    targetRef: string;
    subtotalInr: number;
    gstPct: number;
    status: 'PAID' | 'PENDING' | 'PARTIAL';
    paymentMode: 'RAZORPAY_UPI' | 'CARD' | 'NEFT' | 'CASH_TECH' | 'PENDING';
  }) => Promise<void>;
  onUpdateInvoice?: (id: string, status: 'PAID' | 'PENDING' | 'PARTIAL') => Promise<void>;
  onCreateJobSheet: (payload: Record<string, unknown>) => Promise<void>;
  onUpdateJobStatus?: (id: string, status: JobSheet['status']) => Promise<void>;
  onCompleteJob: (id: string) => Promise<void>;
  onDeleteJobSheet?: (id: string) => Promise<void>;
  onCreateCert: (payload: Record<string, unknown>) => Promise<FitmentCertificate | void>;
  onInitiateCall: (contactName: string, contactType: string, phone: string) => Promise<void>;
  onCreateTicket: (subject: string, ticketType: string, vehicleReg?: string) => Promise<void>;
  onUpdateTicketStatus?: (id: string, status: 'OPEN' | 'ASSIGNED' | 'RESOLVED') => Promise<void>;
  onResolveTicket?: (id: string) => Promise<void>;
  onDeleteTicket?: (id: string) => Promise<void>;
  onCreateEnquiry?: (payload: {
    leadName: string;
    company: string;
    phone: string;
    city: string;
    vehicleCount: number;
    notes?: string;
  }) => Promise<void>;
  onUpdateEnquiryStage?: (id: string, stage: EnquiryLead['stage']) => Promise<void>;
  onDeleteEnquiry?: (id: string) => Promise<void>;
  onCreateAnnouncement: (title: string, body: string, targetScope?: Announcement['targetScope']) => Promise<void>;
  onDeleteAnnouncement?: (id: string) => Promise<void>;
  onApplyBrandPreview: (brandName: string, primary: string, accent: string, customDomain?: string) => Promise<void> | void;
}

const JOB_TYPES = [
  'NEW_INSTALLATION',
  'SIM_CHANGE',
  'DEVICE_CHANGE',
  'WIRE',
  'PAYMENT_COLLECTION',
  'UPLOAD_DOCUMENTS',
  'OTHER',
] as const;

const TICKET_TYPES = [
  'VEHICLE_OFFLINE',
  'ACCOUNT_RELATED',
  'SOFTWARE_DEMO',
  'VIDEO_DEMO',
  'FEATURE_EXPLAIN',
  'SOFTWARE_ERROR',
] as const;

export default function DealerHubView({
  tenants,
  coinTransactions,
  invoices,
  jobSheets,
  fitmentCertificates,
  enquiries,
  tickets,
  callLogs,
  announcements,
  roles,
  onTransferCoins,
  onCreateInvoice,
  onUpdateInvoice,
  onCreateJobSheet,
  onUpdateJobStatus,
  onCompleteJob,
  onDeleteJobSheet,
  onCreateCert,
  onInitiateCall,
  onCreateTicket,
  onUpdateTicketStatus,
  onResolveTicket,
  onDeleteTicket,
  onCreateEnquiry,
  onUpdateEnquiryStage,
  onDeleteEnquiry,
  onCreateAnnouncement,
  onDeleteAnnouncement,
  onApplyBrandPreview,
}: DealerHubViewProps) {
  const [section, setSection] = useState<
    'HIERARCHY' | 'COINS' | 'JOBSHEETS' | 'AIS140' | 'CRM' | 'ROLES' | 'WHITELABEL' | 'ENTERPRISE'
  >('HIERARCHY');

  // Shared error / busy / 2-step delete states
  const [actionErr, setActionErr] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const runSafe = async (key: string, fn: () => Promise<void>) => {
    setActionErr('');
    setBusyKey(key);
    try {
      await fn();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyKey(null);
    }
  };

  // Hierarchy filter
  const [tenantSearch, setTenantSearch] = useState('');

  // Coins & Invoices states
  const [coinTarget, setCoinTarget] = useState('');
  const [coinAmount, setCoinAmount] = useState(25);
  const [coinNote, setCoinNote] = useState('Dealer Credit Allocation');
  const [showAllLedger, setShowAllLedger] = useState(false);

  const [invTenant, setInvTenant] = useState('');
  const [invRef, setInvRef] = useState('Annual Subscription / Coins');
  const [invAmount, setInvAmount] = useState(2500);
  const [invGstPct, setInvGstPct] = useState(18);
  const [invStatus, setInvStatus] = useState<'PENDING' | 'PAID'>('PENDING');
  const [invMode, setInvMode] = useState<'PENDING' | 'RAZORPAY_UPI' | 'CARD' | 'NEFT' | 'CASH_TECH'>('PENDING');

  // JobSheets states
  const [jobFilter, setJobFilter] = useState<'ALL' | 'PENDING' | 'IN_PROGRESS' | 'COMPLETED'>('ALL');
  const [jobReg, setJobReg] = useState('');
  const [jobType, setJobType] = useState<string>('NEW_INSTALLATION');
  const [jobTech, setJobTech] = useState('');
  const [jobPhone, setJobPhone] = useState('');
  const [jobCity, setJobCity] = useState('');
  const [jobNotes, setJobNotes] = useState('');

  // AIS-140 Certificate states (no fabricated fake defaults!)
  const [certReg, setCertReg] = useState('');
  const [certRto, setCertRto] = useState('');
  const [certImei, setCertImei] = useState('');
  const [certIccid, setCertIccid] = useState('');
  const [certChassis, setCertChassis] = useState('');
  const [certEngine, setCertEngine] = useState('');
  const [certCategory, setCertCategory] = useState('Commercial Goods Vehicle');
  const [certSos, setCertSos] = useState(2);
  const [certNavic, setCertNavic] = useState(true);
  const [certPan, setCertPan] = useState('');
  const [certAadhaarLast4, setCertAadhaarLast4] = useState('');
  const [certPhotos, setCertPhotos] = useState<string[]>([]);
  const [selectedCertId, setSelectedCertId] = useState<string>('');

  // CRM states
  const [ticketSub, setTicketSub] = useState('');
  const [ticketType, setTicketType] = useState<string>('VEHICLE_OFFLINE');
  const [ticketVehReg, setTicketVehReg] = useState('');
  const [enqName, setEnqName] = useState('');
  const [enqCompany, setEnqCompany] = useState('');
  const [enqPhone, setEnqPhone] = useState('');
  const [enqCity, setEnqCity] = useState('');
  const [enqVehCount, setEnqVehCount] = useState(5);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annScope, setAnnScope] = useState<Announcement['targetScope']>('ALL_TRANSPORTERS');

  // White-label states
  const [brandName, setBrandName] = useState(tenants[0]?.theme?.brandName || 'VandeTrack');
  const [brandPrimary, setBrandPrimary] = useState(tenants[0]?.theme?.primary || '#0e7a3d');
  const [brandAccent, setBrandAccent] = useState(tenants[0]?.theme?.accent || '#f2790d');
  const [brandDomain, setBrandDomain] = useState(tenants[0]?.customDomain || '');

  useEffect(() => {
    const root = tenants[0];
    if (!root) return;
    setBrandName(root.theme?.brandName || 'VandeTrack');
    setBrandPrimary(root.theme?.primary || '#0e7a3d');
    setBrandAccent(root.theme?.accent || '#f2790d');
    setBrandDomain(root.customDomain || '');
  }, [tenants[0]?.id, tenants[0]?.theme?.brandName, tenants[0]?.theme?.primary, tenants[0]?.theme?.accent, tenants[0]?.customDomain]);

  // Enterprise / Phase 3 states
  const [preflight, setPreflight] = useState<{
    env: string;
    productionReady: boolean;
    requiredReady: number;
    requiredTotal: number;
    optionalReady: number;
    optionalTotal: number;
    items: { key: string; label: string; envKey?: string; hint?: string; ready: boolean; required: boolean }[];
    postgresRls?: { enabled: boolean; rlsTables: string[]; policiesCount: number; error?: string };
  } | null>(null);
  const [pfLoading, setPfLoading] = useState(false);
  const [pfError, setPfError] = useState('');
  const [copiedEnv, setCopiedEnv] = useState(false);

  const [webhooks, setWebhooks] = useState<
    {
      id: string;
      name: string;
      url: string;
      events: string[];
      enabled: boolean;
      secretPreview: string;
      lastStatus?: number | null;
      lastTriggeredAt?: string;
    }[]
  >([]);
  const [whLoading, setWhLoading] = useState(false);
  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');
  const [whSecret, setWhSecret] = useState('');
  const [whEvents, setWhEvents] = useState<('position' | 'alert' | 'vehicle')[]>(['position', 'alert']);
  const [whError, setWhError] = useState('');
  const [whMsg, setWhMsg] = useState('');
  const [whTestingId, setWhTestingId] = useState<string | null>(null);

  const [vahanReg, setVahanReg] = useState('');
  const [vahanBusy, setVahanBusy] = useState(false);
  const [vahanResult, setVahanResult] = useState<{ mode: string; text: string; data?: unknown } | null>(null);
  const [sarathiDl, setSarathiDl] = useState('');
  const [sarathiDob, setSarathiDob] = useState('');
  const [sarathiBusy, setSarathiBusy] = useState(false);
  const [sarathiResult, setSarathiResult] = useState<{ mode: string; text: string; data?: unknown } | null>(null);

  const loadEnterpriseData = useCallback(async () => {
    setPfLoading(true);
    setWhLoading(true);
    setPfError('');
    setWhError('');
    const [pfRes, whRes] = await Promise.allSettled([
      apiFetch<NonNullable<typeof preflight>>('/api/ops/preflight'),
      apiFetch<{ webhooks: typeof webhooks }>('/api/integrations/webhooks'),
    ]);
    if (pfRes.status === 'fulfilled') setPreflight(pfRes.value);
    else setPfError(pfRes.reason instanceof Error ? pfRes.reason.message : 'Unable to load launch preflight (live API required).');
    if (whRes.status === 'fulfilled') setWebhooks(whRes.value.webhooks);
    else setWhError(whRes.reason instanceof Error ? whRes.reason.message : 'Unable to load webhooks.');
    setPfLoading(false);
    setWhLoading(false);
  }, []);

  useEffect(() => {
    if (section !== 'ENTERPRISE') return;
    void loadEnterpriseData();
  }, [section, loadEnterpriseData]);

  // Derived safe defaults
  const targetTenants = tenants.slice(1);
  const effectiveCoinTarget =
    coinTarget && targetTenants.some((t) => t.id === coinTarget) ? coinTarget : targetTenants[0]?.id || '';
  const selectedCert =
    (selectedCertId && fitmentCertificates.find((c) => c.id === selectedCertId)) || fitmentCertificates[0] || null;
  const filteredTenants = tenants.filter((t) => {
    const q = tenantSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      t.name.toLowerCase().includes(q) ||
      t.city.toLowerCase().includes(q) ||
      t.type.toLowerCase().includes(q) ||
      (t.customDomain || '').toLowerCase().includes(q)
    );
  });
  const filteredJobs = jobSheets.filter((j) => jobFilter === 'ALL' || j.status === jobFilter);
  const visibleLedger = showAllLedger ? coinTransactions : coinTransactions.slice(0, 8);

  const renderDeleteButton = (id: string, label: string, onConfirm: () => Promise<void>) => {
    if (confirmDeleteId === id) {
      return (
        <span className="inline-flex items-center gap-1">
          <button
            type="button"
            disabled={busyKey === `del-${id}`}
            onClick={() =>
              void runSafe(`del-${id}`, async () => {
                await onConfirm();
                setConfirmDeleteId(null);
              })
            }
            className="rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
          >
            Confirm
          </button>
          <button
            type="button"
            onClick={() => setConfirmDeleteId(null)}
            className="rounded-full border border-vt-line px-2 py-0.5 text-[10px] font-bold text-vt-muted"
          >
            No
          </button>
        </span>
      );
    }
    return (
      <button
        type="button"
        onClick={() => setConfirmDeleteId(id)}
        className="p-1 text-vt-muted hover:text-red-600"
        title={`Delete ${label}`}
        aria-label={`Delete ${label}`}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    );
  };

  const navItems = [
    { key: 'HIERARCHY', label: 'Resellers & Dealers', icon: Building2 },
    { key: 'COINS', label: 'Coins & GST Billing', icon: Coins },
    { key: 'JOBSHEETS', label: 'Technician Jobs', icon: Wrench },
    { key: 'AIS140', label: 'AIS-140 Certificate', icon: ShieldCheck },
    { key: 'CRM', label: 'Calling, CRM & Tickets', icon: PhoneCall },
    { key: 'ROLES', label: 'RBAC Roles', icon: TicketCheck },
    { key: 'WHITELABEL', label: 'White-Label Theme', icon: Palette },
    { key: 'ENTERPRISE', label: 'India APIs & Launch', icon: Globe },
  ] as const;

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 pb-24 pt-4 sm:px-5 md:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-vt-green px-4 py-3 text-white shadow-md">
        <div>
          <h1 className="font-display text-base font-bold">Dealer, Reseller, Calling &amp; AIS-140 Hub</h1>
          <p className="text-[11px] opacity-85">
            Multi-tier scaling · Coin Banking · GST Invoices · JobSheets · AIS-140 Fitment Certs
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 font-display text-xs font-bold">
          <Coins className="h-4 w-4 text-amber-300" />
          {(tenants[0]?.coinBalance ?? 0).toLocaleString('en-IN')} Coins
        </div>
      </div>

      <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
        {navItems.map((it) => {
          const Icon = it.icon;
          const active = section === it.key;
          return (
            <button
              key={it.key}
              type="button"
              onClick={() => {
                setSection(it.key);
                setActionErr('');
                setConfirmDeleteId(null);
              }}
              className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-bold transition ${
                active ? 'bg-vt-orange text-white shadow' : 'border border-vt-line bg-vt-card text-vt-muted hover:text-vt-ink'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {it.label}
            </button>
          );
        })}
      </div>

      {actionErr && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
        >
          <span>{actionErr}</span>
          <button type="button" onClick={() => setActionErr('')} aria-label="Dismiss error">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 1. Multi-Tier Hierarchy */}
      {section === 'HIERARCHY' && (
        <div className="space-y-3">
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
            <input
              type="text"
              aria-label="Search tenants"
              placeholder="Search reseller, dealer, city or domain..."
              value={tenantSearch}
              onChange={(e) => setTenantSearch(e.target.value)}
              className="vt-pill-input w-full py-2 pl-8 pr-8 text-xs text-vt-ink"
            />
            {tenantSearch && (
              <button
                type="button"
                onClick={() => setTenantSearch('')}
                aria-label="Clear tenant search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-vt-muted"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {filteredTenants.length === 0 ? (
            <div className="vt-card p-6 text-center text-xs text-vt-muted">No matching accounts found.</div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {filteredTenants.map((t) => (
                <div key={t.id} className="vt-card p-4">
                  <div className="flex items-center justify-between">
                    <span className="rounded-full bg-vt-greenSoft px-2 py-0.5 text-[10px] font-bold text-vt-green">{t.type}</span>
                    <span className="text-[11px] font-bold text-vt-orange">{t.coinBalance.toLocaleString('en-IN')} Coins</span>
                  </div>
                  <h3 className="mt-2 font-display text-sm font-bold text-vt-ink">{t.name}</h3>
                  <p className="text-xs text-vt-muted">
                    {t.city}, {t.state} · Domain: {t.customDomain || '—'}
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-2 border-t border-vt-line pt-2.5 text-[11px]">
                    <div><span className="text-vt-muted">Vehicles:</span> <b>{t.vehicleCount}</b></div>
                    <div><span className="text-vt-muted">Alert Wallet:</span> <b>{formatInr(t.alertWalletInr)}</b></div>
                    <div><span className="text-vt-muted">History Lock:</span> <b>{t.dataRestrictionDays}d</b></div>
                    <div><span className="text-vt-muted">POI Radius:</span> <b>{t.nearestPoiRadiusM}m</b></div>
                  </div>
                  <button
                    type="button"
                    disabled={busyKey === `call-${t.id}`}
                    onClick={() => void runSafe(`call-${t.id}`, () => onInitiateCall(t.name, 'DEALER', t.phone))}
                    className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full bg-vt-greenSoft py-1.5 text-xs font-bold text-vt-green hover:bg-vt-green hover:text-white disabled:opacity-50"
                  >
                    <PhoneCall className="h-3.5 w-3.5" /> Click-to-Call ({t.phone})
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 2. Coins & GST Invoicing */}
      {section === 'COINS' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!effectiveCoinTarget) {
                  setActionErr('No downstream account available for coin transfer.');
                  return;
                }
                if (coinAmount < 1 || !Number.isInteger(coinAmount)) {
                  setActionErr('Coin amount must be a positive whole number.');
                  return;
                }
                if (tenants[0] && coinAmount > tenants[0].coinBalance) {
                  setActionErr('Insufficient coin balance in source account.');
                  return;
                }
                void runSafe('coin-transfer', async () => {
                  await onTransferCoins(effectiveCoinTarget, coinAmount, coinNote.trim() || 'Dealer Credit Allocation');
                  setCoinNote('Dealer Credit Allocation');
                });
              }}
              className="vt-card space-y-3 p-4"
            >
              <h3 className="font-display text-sm font-bold text-vt-ink">Coin Banking Transfer</h3>
              {targetTenants.length === 0 ? (
                <p className="text-xs text-vt-muted">No downstream dealer or client accounts exist yet.</p>
              ) : (
                <>
                  <select
                    aria-label="Target Account"
                    value={effectiveCoinTarget}
                    onChange={(e) => setCoinTarget(e.target.value)}
                    className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
                  >
                    {targetTenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} (Bal: {t.coinBalance.toLocaleString('en-IN')})
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      required
                      type="number"
                      min={1}
                      step={1}
                      aria-label="Coin Amount"
                      value={coinAmount}
                      onChange={(e) => setCoinAmount(Number(e.target.value))}
                      className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
                    />
                    <input
                      aria-label="Transfer Note"
                      placeholder="Reference / Note"
                      value={coinNote}
                      onChange={(e) => setCoinNote(e.target.value)}
                      className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyKey === 'coin-transfer'}
                    className="w-full rounded-full bg-vt-green py-2.5 text-xs font-bold text-white disabled:opacity-50"
                  >
                    {busyKey === 'coin-transfer' ? 'Transferring...' : 'Transfer Coins'}
                  </button>
                </>
              )}
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!invTenant.trim()) {
                  setActionErr('Client / tenant name is required.');
                  return;
                }
                if (invAmount <= 0) {
                  setActionErr('Invoice subtotal must be greater than ₹0.');
                  return;
                }
                void runSafe('create-inv', async () => {
                  await onCreateInvoice({
                    tenantName: invTenant.trim(),
                    targetRef: invRef.trim() || 'GPS Subscription Renewal',
                    subtotalInr: Number(invAmount),
                    gstPct: Number(invGstPct),
                    status: invStatus,
                    paymentMode: invStatus === 'PENDING' ? 'PENDING' : invMode === 'PENDING' ? 'RAZORPAY_UPI' : invMode,
                  });
                  setInvTenant('');
                });
              }}
              className="vt-card space-y-3 p-4"
            >
              <h3 className="font-display text-sm font-bold text-vt-ink">Create GST Invoice (Razorpay Ready)</h3>
              <input
                required
                aria-label="Invoice Client Name"
                placeholder="Client / Transporter Name *"
                value={invTenant}
                onChange={(e) => setInvTenant(e.target.value)}
                className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
              />
              <input
                required
                aria-label="Invoice Description"
                placeholder="Description / Ref *"
                value={invRef}
                onChange={(e) => setInvRef(e.target.value)}
                className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
              />
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <input
                  required
                  type="number"
                  min={1}
                  aria-label="Subtotal INR"
                  placeholder="Subtotal ₹"
                  value={invAmount}
                  onChange={(e) => setInvAmount(Number(e.target.value))}
                  className="vt-pill-input px-3 py-2 text-xs text-vt-ink"
                />
                <input
                  required
                  type="number"
                  min={0}
                  max={28}
                  aria-label="GST Percent"
                  title="GST %"
                  value={invGstPct}
                  onChange={(e) => setInvGstPct(Number(e.target.value))}
                  className="vt-pill-input px-3 py-2 text-xs text-vt-ink"
                />
                <select
                  aria-label="Invoice Status"
                  value={invStatus}
                  onChange={(e) => setInvStatus(e.target.value as 'PENDING' | 'PAID')}
                  className="vt-pill-input px-3 py-2 text-xs text-vt-ink"
                >
                  <option value="PENDING">PENDING</option>
                  <option value="PAID">PAID</option>
                </select>
                <select
                  aria-label="Payment Mode"
                  value={invMode}
                  onChange={(e) => setInvMode(e.target.value as typeof invMode)}
                  className="vt-pill-input px-3 py-2 text-xs text-vt-ink"
                >
                  <option value="PENDING">Pending</option>
                  <option value="RAZORPAY_UPI">UPI</option>
                  <option value="NEFT">NEFT</option>
                  <option value="CARD">Card</option>
                  <option value="CASH_TECH">Cash</option>
                </select>
              </div>
              <p className="text-[11px] text-vt-muted">
                Subtotal {formatInr(invAmount || 0)} + GST ({invGstPct}%) {formatInr(((invAmount || 0) * invGstPct) / 100)} ={' '}
                <b>{formatInr((invAmount || 0) * (1 + invGstPct / 100))}</b>
              </p>
              <button
                type="submit"
                disabled={busyKey === 'create-inv'}
                className="w-full rounded-full bg-vt-orange py-2.5 text-xs font-bold text-white disabled:opacity-50"
              >
                {busyKey === 'create-inv' ? 'Generating...' : 'Generate GST Invoice'}
              </button>
            </form>
          </div>

          <div className="space-y-4">
            <div className="vt-card overflow-x-auto p-3">
              <h3 className="mb-2 px-1 font-display text-sm font-bold text-vt-ink">Recent Invoices ({invoices.length})</h3>
              <table className="w-full min-w-[420px] text-left text-xs">
                <thead className="border-b border-vt-line text-[10px] uppercase text-vt-muted">
                  <tr>
                    <th className="py-2">Invoice #</th>
                    <th>Client</th>
                    <th>Total</th>
                    <th>Status</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-vt-line">
                  {invoices.map((i) => (
                    <tr key={i.id}>
                      <td className="py-2 font-mono font-bold">{i.invoiceNumber}</td>
                      <td>{i.tenantName}</td>
                      <td className="font-display font-bold text-[#1976d2]">{formatInr(i.totalInr)}</td>
                      <td>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            i.status === 'PAID'
                              ? 'bg-vt-greenSoft text-vt-green'
                              : 'bg-vt-orangeSoft text-[#9a4600]'
                          }`}
                        >
                          {i.status}
                        </span>
                      </td>
                      <td className="text-right">
                        {onUpdateInvoice && (
                          <button
                            type="button"
                            disabled={busyKey === `inv-${i.id}`}
                            onClick={() =>
                              void runSafe(`inv-${i.id}`, () =>
                                onUpdateInvoice(i.id, i.status === 'PAID' ? 'PENDING' : 'PAID')
                              )
                            }
                            className="rounded-full border border-vt-line px-2 py-0.5 text-[10px] font-bold text-vt-ink hover:border-vt-green"
                          >
                            {i.status === 'PAID' ? 'Mark Unpaid' : 'Mark Paid'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {invoices.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-vt-muted">
                        No invoices generated yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="vt-card space-y-2 p-3">
              <div className="flex items-center justify-between px-1">
                <h3 className="font-display text-sm font-bold text-vt-ink">Wallet Ledger ({coinTransactions.length})</h3>
                {coinTransactions.length > 8 && (
                  <button
                    type="button"
                    onClick={() => setShowAllLedger((s) => !s)}
                    className="text-[11px] font-bold text-vt-green hover:underline"
                  >
                    {showAllLedger ? 'Show Recent' : `Show All (${coinTransactions.length})`}
                  </button>
                )}
              </div>
              {visibleLedger.length === 0 ? (
                <p className="py-4 text-center text-xs text-vt-muted">No wallet transactions yet.</p>
              ) : (
                visibleLedger.map((c) => {
                  const isOut = c.txType === 'TRANSFER_OUT' || c.txType === 'DEBIT';
                  return (
                    <div key={c.id} className="flex items-center justify-between border-b border-vt-line pb-2 text-xs last:border-0">
                      <div className="min-w-0 pr-2">
                        <div className="truncate font-bold text-vt-ink">{c.counterpartyName}</div>
                        <div className="truncate text-[11px] text-vt-muted">
                          {c.txType.replace(/_/g, ' ')} · {c.note}
                        </div>
                      </div>
                      <div
                        className={`shrink-0 text-right font-display font-bold ${
                          isOut ? 'text-red-600 dark:text-red-400' : 'text-vt-green'
                        }`}
                      >
                        {isOut ? '−' : '+'}
                        {c.walletKind === 'COIN' ? `${c.amount} Coins` : formatInr(c.amount)}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3. Technician JobSheets */}
      {section === 'JOBSHEETS' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[340px_1fr]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!isValidIndianReg(jobReg)) {
                setActionErr('Enter a valid Indian vehicle registration number (e.g. RJ14 VT 1001).');
                return;
              }
              if (jobPhone.trim() && !isValidIndianPhone(jobPhone)) {
                setActionErr('Technician phone must be a valid 10-digit Indian mobile number.');
                return;
              }
              void runSafe('create-job', async () => {
                await onCreateJobSheet({
                  vehicleReg: jobReg.trim().toUpperCase(),
                  jobType,
                  technicianName: jobTech.trim() || undefined,
                  technicianPhone: jobPhone.trim() || undefined,
                  city: jobCity.trim() || undefined,
                  notes: jobNotes.trim() || undefined,
                });
                setJobReg('');
                setJobTech('');
                setJobPhone('');
                setJobCity('');
                setJobNotes('');
              });
            }}
            className="vt-card space-y-2.5 p-4"
          >
            <h3 className="font-display text-sm font-bold text-vt-ink">Create Technician JobSheet</h3>
            <input
              required
              aria-label="Job Vehicle Number"
              value={jobReg}
              onChange={(e) => setJobReg(e.target.value)}
              placeholder="Vehicle Number *"
              className="vt-pill-input w-full px-3.5 py-2 text-xs uppercase text-vt-ink"
            />
            <select
              aria-label="Job Type"
              value={jobType}
              onChange={(e) => setJobType(e.target.value)}
              className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
            >
              {JOB_TYPES.map((j) => (
                <option key={j} value={j}>
                  {j.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
            <input
              aria-label="Technician Name"
              value={jobTech}
              onChange={(e) => setJobTech(e.target.value)}
              placeholder="Technician Name"
              className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="tel"
                inputMode="numeric"
                maxLength={10}
                aria-label="Technician Phone"
                value={jobPhone}
                onChange={(e) => setJobPhone(sanitizePhoneInput(e.target.value))}
                placeholder="10-digit phone"
                className="vt-pill-input w-full px-3 py-2 text-xs text-vt-ink"
              />
              <input
                aria-label="City"
                value={jobCity}
                onChange={(e) => setJobCity(e.target.value)}
                placeholder="City"
                className="vt-pill-input w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <textarea
              rows={2}
              aria-label="Job Notes"
              value={jobNotes}
              onChange={(e) => setJobNotes(e.target.value)}
              placeholder="Installation / wiring notes..."
              className="w-full rounded-xl border border-vt-line bg-vt-surface2 p-2.5 text-xs text-vt-ink"
            />
            <button
              type="submit"
              disabled={busyKey === 'create-job'}
              className="w-full rounded-full bg-vt-green py-2.5 text-xs font-bold text-white disabled:opacity-50"
            >
              {busyKey === 'create-job' ? 'Assigning...' : 'Assign JobSheet'}
            </button>
          </form>

          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {(['ALL', 'PENDING', 'IN_PROGRESS', 'COMPLETED'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setJobFilter(st)}
                  className={`rounded-full px-3 py-1 text-[11px] font-bold ${
                    jobFilter === st ? 'bg-vt-green text-white' : 'border border-vt-line bg-vt-card text-vt-muted'
                  }`}
                >
                  {st.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
            {filteredJobs.length === 0 ? (
              <div className="vt-card p-6 text-center text-xs text-vt-muted">No job sheets match this filter.</div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {filteredJobs.map((j) => (
                  <div key={j.id} className="vt-card p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-full bg-vt-orangeSoft px-2 py-0.5 text-[10px] font-bold text-[#9a4600]">
                        {j.jobType.replace(/_/g, ' ')}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            j.status === 'COMPLETED'
                              ? 'bg-vt-greenSoft text-vt-green'
                              : j.status === 'IN_PROGRESS'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-blue-50 text-blue-700'
                          }`}
                        >
                          {j.status.replace(/_/g, ' ')}
                        </span>
                        {onDeleteJobSheet && renderDeleteButton(j.id, `job ${j.vehicleReg}`, () => onDeleteJobSheet(j.id))}
                      </div>
                    </div>
                    <div className="mt-2 font-display text-sm font-bold text-vt-ink">{j.vehicleReg}</div>
                    <p className="text-xs text-vt-muted">
                      {j.technicianName} {j.city ? `· ${j.city}` : ''} · {j.scheduledAt}
                    </p>
                    {j.notes && <p className="mt-1 text-xs text-vt-ink">{j.notes}</p>}
                    {j.status !== 'COMPLETED' && (
                      <div className="mt-3 flex gap-2">
                        {j.status === 'PENDING' && onUpdateJobStatus && (
                          <button
                            type="button"
                            disabled={busyKey === `job-${j.id}`}
                            onClick={() => void runSafe(`job-${j.id}`, () => onUpdateJobStatus(j.id, 'IN_PROGRESS'))}
                            className="flex-1 rounded-full border border-vt-orange py-1.5 text-xs font-bold text-vt-orange"
                          >
                            Start Job
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyKey === `job-done-${j.id}`}
                          onClick={() => void runSafe(`job-done-${j.id}`, () => onCompleteJob(j.id))}
                          className="flex-1 rounded-full bg-vt-green py-1.5 text-xs font-bold text-white disabled:opacity-50"
                        >
                          Mark Completed
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. AIS-140 / NavIC Fitment Certificate */}
      {section === 'AIS140' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[340px_1fr]">
          <div className="space-y-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!isValidIndianReg(certReg)) {
                  setActionErr('Enter a valid Indian vehicle registration number (e.g. RJ14 VT 1001).');
                  return;
                }
                if (!isValidRtoCode(certRto)) {
                  setActionErr('Enter a valid Indian RTO code (e.g. RJ-14).');
                  return;
                }
                void runSafe('create-cert', async () => {
                  const created = await onCreateCert({
                    vehicleReg: certReg.trim().toUpperCase(),
                    vehicleCategory: certCategory.trim() || undefined,
                    rtoCode: certRto.trim().toUpperCase(),
                    imei: certImei.trim(),
                    iccid: certIccid.trim() || undefined,
                    chassisNumber: certChassis.trim().toUpperCase() || undefined,
                    engineNumber: certEngine.trim().toUpperCase() || undefined,
                    sosCount: Number(certSos),
                    hasNavic: certNavic,
                    panNumber: certPan.trim().toUpperCase() || undefined,
                    aadhaarLast4: certAadhaarLast4.trim() || undefined,
                    fitmentImages: certPhotos.length > 0 ? certPhotos : undefined,
                  });
                  if (created?.id) setSelectedCertId(created.id);
                  setCertReg('');
                  setCertImei('');
                  setCertIccid('');
                  setCertChassis('');
                  setCertPan('');
                  setCertAadhaarLast4('');
                  setCertPhotos([]);
                  setCertEngine('');
                });
              }}
              className="vt-card space-y-2.5 p-4"
            >
              <h3 className="font-display text-sm font-bold text-vt-ink">Issue AIS-140 / NavIC Certificate</h3>
              <input
                required
                aria-label="Certificate Vehicle Registration"
                value={certReg}
                onChange={(e) => setCertReg(e.target.value)}
                placeholder="Vehicle Reg # * (e.g. RJ14 VT 1001)"
                className="vt-pill-input w-full px-3.5 py-2 text-xs uppercase text-vt-ink"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  aria-label="RTO Code"
                  value={certRto}
                  onChange={(e) => setCertRto(e.target.value)}
                  placeholder="RTO Code * (e.g. RJ-14)"
                  className="vt-pill-input w-full px-3 py-2 text-xs uppercase text-vt-ink"
                />
                <input
                  type="number"
                  min={1}
                  max={8}
                  aria-label="SOS Buttons"
                  value={certSos}
                  onChange={(e) => setCertSos(Number(e.target.value))}
                  placeholder="SOS Buttons"
                  className="vt-pill-input w-full px-3 py-2 text-xs text-vt-ink"
                />
              </div>
              <input
                required
                pattern="\d{15}"
                title="15-digit IMEI"
                aria-label="15-digit IMEI"
                value={certImei}
                onChange={(e) => setCertImei(e.target.value)}
                placeholder="15-digit IMEI *"
                className="vt-pill-input w-full px-3.5 py-2 font-mono text-xs text-vt-ink"
              />
              <input
                aria-label="eSIM ICCID"
                value={certIccid}
                onChange={(e) => setCertIccid(e.target.value)}
                placeholder="eSIM ICCID"
                className="vt-pill-input w-full px-3.5 py-2 font-mono text-xs text-vt-ink"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  aria-label="Chassis Number"
                  value={certChassis}
                  onChange={(e) => setCertChassis(e.target.value)}
                  placeholder="Chassis #"
                  className="vt-pill-input w-full px-3 py-2 font-mono text-xs uppercase text-vt-ink"
                />
                <input
                  aria-label="Engine Number"
                  value={certEngine}
                  onChange={(e) => setCertEngine(e.target.value)}
                  placeholder="Engine #"
                  className="vt-pill-input w-full px-3 py-2 font-mono text-xs uppercase text-vt-ink"
                />
              </div>
              <input
                aria-label="Vehicle Category"
                value={certCategory}
                onChange={(e) => setCertCategory(e.target.value)}
                placeholder="Vehicle Category"
                className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  aria-label="Owner PAN Number"
                  maxLength={10}
                  value={certPan}
                  onChange={(e) => setCertPan(e.target.value.toUpperCase())}
                  placeholder="PAN # (optional)"
                  className="vt-pill-input w-full px-3 py-2 font-mono text-xs uppercase text-vt-ink"
                />
                <input
                  aria-label="Owner Aadhaar Last 4 Digits"
                  inputMode="numeric"
                  maxLength={4}
                  value={certAadhaarLast4}
                  onChange={(e) => setCertAadhaarLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="Aadhaar last 4"
                  className="vt-pill-input w-full px-3 py-2 font-mono text-xs text-vt-ink"
                />
              </div>
              <div className="space-y-1.5 rounded-xl border border-vt-line bg-vt-surface2 p-2.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-vt-ink">
                  <span>Fitment Photos ({certPhotos.length}/4)</span>
                  <label className="cursor-pointer rounded-full bg-vt-greenSoft px-2.5 py-0.5 text-[10px] font-bold text-vt-green hover:bg-vt-green hover:text-white">
                    + Upload
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        const files = Array.from(e.target.files || []);
                        e.target.value = '';
                        const room = Math.max(0, 4 - certPhotos.length);
                        for (const file of files.slice(0, room)) {
                          if (file.size > 450_000) {
                            setActionErr(`Photo "${file.name}" exceeds 450 KB. Compress it before uploading.`);
                            continue;
                          }
                          const reader = new FileReader();
                          reader.onload = () => {
                            if (typeof reader.result === 'string') {
                              setCertPhotos((prev) => (prev.length < 4 ? [...prev, reader.result as string] : prev));
                            }
                          };
                          reader.readAsDataURL(file);
                        }
                      }}
                    />
                  </label>
                </div>
                {certPhotos.length > 0 ? (
                  <div className="grid grid-cols-4 gap-1.5">
                    {certPhotos.map((src, i) => (
                      <div key={i} className="relative overflow-hidden rounded-lg border border-vt-line">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={src} alt={`Fitment ${i + 1}`} className="h-12 w-full object-cover" />
                        <button
                          type="button"
                          onClick={() => setCertPhotos((prev) => prev.filter((_, idx) => idx !== i))}
                          aria-label={`Remove photo ${i + 1}`}
                          className="absolute right-0.5 top-0.5 rounded-full bg-black/70 p-0.5 text-white"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[10px] text-vt-muted">Optional: JPEG/PNG/WebP up to 450 KB each (max 4 photos).</p>
                )}
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-vt-ink">
                <input
                  type="checkbox"
                  checked={certNavic}
                  onChange={(e) => setCertNavic(e.target.checked)}
                  className="accent-[#0e7a3d]"
                />
                IRNSS / NavIC Hardware Supported
              </label>
              <button
                type="submit"
                disabled={busyKey === 'create-cert'}
                className="w-full rounded-full bg-vt-orange py-2.5 text-xs font-bold text-white disabled:opacity-50"
              >
                {busyKey === 'create-cert' ? 'Issuing...' : 'Generate 3-Copy Certificate'}
              </button>
            </form>

            <div className="space-y-2">
              {fitmentCertificates.length === 0 ? (
                <div className="vt-card p-4 text-center text-xs text-vt-muted">No certificates issued yet.</div>
              ) : (
                fitmentCertificates.map((fc) => (
                  <button
                    key={fc.id}
                    type="button"
                    onClick={() => setSelectedCertId(fc.id)}
                    className={`vt-card w-full p-3 text-left ${
                      selectedCert?.id === fc.id ? 'border-vt-green ring-2 ring-vt-greenSoft' : ''
                    }`}
                  >
                    <div className="font-display text-xs font-bold text-vt-green">{fc.certificateNo}</div>
                    <div className="text-xs font-bold text-vt-ink">
                      {fc.vehicleReg} · {fc.rtoCode}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          {selectedCert && (
            <div className="vt-card border-2 border-vt-green/30 p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-vt-line pb-4">
                <div className="flex items-center gap-3">
                  <div className="rounded-lg bg-white p-1">
                    <img src="/images/vandetrack-logo.png" alt="VandeTrack" className="h-9 w-auto" />
                  </div>
                  <div>
                    <div className="font-display text-base font-extrabold text-vt-green">AIS-140 VLTD FITMENT CERTIFICATE</div>
                    <div className="text-[11px] font-semibold text-vt-muted">
                      {selectedCert.hasNavic ? 'IRNSS / NavIC Compliant' : 'GNSS (GPS) Fitment'} · Dealer / Customer / Department Copies
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="no-print inline-flex items-center gap-1 rounded-full bg-[#212121] px-3.5 py-1.5 text-xs font-bold text-white"
                >
                  <Printer className="h-3.5 w-3.5" /> Print Certificate
                </button>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                <div><span className="text-vt-muted">Certificate #</span><div className="font-mono font-bold">{selectedCert.certificateNo}</div></div>
                <div><span className="text-vt-muted">Vehicle Reg #</span><div className="font-display font-bold">{selectedCert.vehicleReg}</div></div>
                <div><span className="text-vt-muted">RTO Code</span><div className="font-bold">{selectedCert.rtoCode}</div></div>
                <div><span className="text-vt-muted">Device Model</span><div className="font-bold">{selectedCert.deviceModel}</div></div>
                <div><span className="text-vt-muted">IMEI</span><div className="font-mono font-bold">{selectedCert.imei}</div></div>
                <div><span className="text-vt-muted">eSIM ICCID</span><div className="font-mono font-bold">{selectedCert.iccid || '—'}</div></div>
                <div><span className="text-vt-muted">Chassis #</span><div className="font-mono font-bold">{selectedCert.chassisNumber || '—'}</div></div>
                <div><span className="text-vt-muted">Engine #</span><div className="font-mono font-bold">{selectedCert.engineNumber || '—'}</div></div>
                <div>
                  <span className="text-vt-muted">SOS &amp; NavIC</span>
                  <div className={`font-bold ${selectedCert.hasNavic ? 'text-vt-green' : 'text-vt-ink'}`}>
                    {selectedCert.sosCount} SOS · {selectedCert.hasNavic ? 'NavIC YES' : 'GPS Only'}
                  </div>
                </div>
                <div><span className="text-vt-muted">Vendor</span><div className="font-bold">{selectedCert.vendorName}</div></div>
                <div><span className="text-vt-muted">Authorized Dealer</span><div className="font-bold">{selectedCert.dealerName}</div></div>
                {(selectedCert.panNumber || selectedCert.aadhaarLast4) && (
                  <div>
                    <span className="text-vt-muted">Owner KYC</span>
                    <div className="font-mono font-bold">
                      {selectedCert.panNumber ? `PAN: ${selectedCert.panNumber}` : ''}
                      {selectedCert.panNumber && selectedCert.aadhaarLast4 ? ' · ' : ''}
                      {selectedCert.aadhaarLast4 ? `Aadhaar: XXXX-${selectedCert.aadhaarLast4}` : ''}
                    </div>
                  </div>
                )}
                <div><span className="text-vt-muted">Valid Until</span><div className="font-bold text-vt-orange">{selectedCert.validUntil}</div></div>
              </div>
              {selectedCert.fitmentImages && selectedCert.fitmentImages.length > 0 && (
                <div className="mt-4 border-t border-vt-line pt-3">
                  <div className="mb-2 text-[11px] font-bold uppercase text-vt-muted">Fitment Photographic Proof</div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {selectedCert.fitmentImages.map((src, idx) => (
                      <div key={idx} className="overflow-hidden rounded-lg border border-vt-line">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={src} alt={`Fitment proof ${idx + 1}`} className="h-24 w-full object-cover" />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-5 flex flex-wrap gap-2">
                {selectedCert.copies.map((c) => (
                  <span key={c} className="rounded-full bg-vt-greenSoft px-3 py-1 text-[10px] font-extrabold text-vt-green">
                    ✓ {c} COPY READY
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. CRM Enquiries, Click-to-Call, Tickets & Announcements */}
      {section === 'CRM' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="vt-card space-y-3 p-4">
            <h3 className="font-display text-sm font-bold text-vt-ink">Enquiry Leads &amp; Click-to-Call ({enquiries.length})</h3>
            {onCreateEnquiry && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!isValidIndianPhone(enqPhone)) {
                    setActionErr('Lead phone must be a valid 10-digit Indian mobile number (starting with 6–9).');
                    return;
                  }
                  void runSafe('create-enq', async () => {
                    await onCreateEnquiry({
                      leadName: enqName.trim(),
                      company: enqCompany.trim(),
                      phone: enqPhone.trim(),
                      city: enqCity.trim(),
                      vehicleCount: Math.max(1, Number(enqVehCount || 1)),
                    });
                    setEnqName('');
                    setEnqCompany('');
                    setEnqPhone('');
                    setEnqCity('');
                    setEnqVehCount(5);
                  });
                }}
                className="grid grid-cols-2 gap-2"
              >
                <input required aria-label="Lead Name" placeholder="Lead Name *" value={enqName} onChange={(e) => setEnqName(e.target.value)} className="vt-pill-input px-3 py-1.5 text-xs" />
                <input required type="tel" inputMode="numeric" maxLength={10} aria-label="Lead Phone" placeholder="10-digit Phone *" value={enqPhone} onChange={(e) => setEnqPhone(sanitizePhoneInput(e.target.value))} className="vt-pill-input px-3 py-1.5 text-xs" />
                <input aria-label="Company" placeholder="Company" value={enqCompany} onChange={(e) => setEnqCompany(e.target.value)} className="vt-pill-input px-3 py-1.5 text-xs" />
                <div className="flex gap-2">
                  <input aria-label="City" placeholder="City" value={enqCity} onChange={(e) => setEnqCity(e.target.value)} className="vt-pill-input min-w-0 flex-1 px-3 py-1.5 text-xs" />
                  <input type="number" min={1} aria-label="Vehicle Count" title="Vehicle Count" value={enqVehCount} onChange={(e) => setEnqVehCount(Number(e.target.value))} className="vt-pill-input w-16 px-2 py-1.5 text-xs" />
                </div>
                <button type="submit" disabled={busyKey === 'create-enq'} className="col-span-2 rounded-full bg-vt-green py-1.5 text-xs font-bold text-white disabled:opacity-50">
                  Add Enquiry Lead
                </button>
              </form>
            )}
            {enquiries.length === 0 ? (
              <p className="py-4 text-center text-xs text-vt-muted">No enquiry leads added yet.</p>
            ) : (
              enquiries.map((e) => (
                <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-vt-line bg-vt-surface2 p-3 text-xs">
                  <div>
                    <div className="font-bold text-vt-ink">
                      {e.leadName}
                      {e.company ? ` · ${e.company}` : ''}
                    </div>
                    <div className="text-vt-muted">
                      {e.city || '—'} · {e.vehicleCount} vehicles · {e.phone}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {onUpdateEnquiryStage ? (
                      <select
                        aria-label={`Stage for ${e.leadName}`}
                        value={e.stage}
                        onChange={(ev) =>
                          void runSafe(`enq-${e.id}`, () =>
                            onUpdateEnquiryStage(e.id, ev.target.value as EnquiryLead['stage'])
                          )
                        }
                        className="rounded-full border border-vt-line bg-vt-card px-2 py-1 text-[10px] font-bold text-vt-ink"
                      >
                        {(['NEW', 'CONTACTED', 'DEMO', 'NEGOTIATION', 'WON'] as const).map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="rounded-full bg-vt-card px-2 py-0.5 text-[10px] font-bold text-vt-muted">{e.stage}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => void runSafe(`call-enq-${e.id}`, () => onInitiateCall(e.leadName, 'ENQUIRY', e.phone))}
                      className="inline-flex items-center gap-1 rounded-full bg-vt-green px-3 py-1.5 text-[11px] font-bold text-white"
                    >
                      <PhoneCall className="h-3 w-3" /> Call
                    </button>
                    {onDeleteEnquiry && renderDeleteButton(e.id, `lead ${e.leadName}`, () => onDeleteEnquiry(e.id))}
                  </div>
                </div>
              ))
            )}

            <h4 className="pt-2 text-xs font-bold uppercase text-vt-muted">Recent Call Logs (Exotel)</h4>
            {callLogs.length === 0 ? (
              <p className="text-xs text-vt-muted">No call logs yet.</p>
            ) : (
              callLogs.slice(0, 6).map((cl) => (
                <div key={cl.id} className="flex items-center justify-between border-b border-vt-line pb-1.5 text-xs last:border-0">
                  <div className="min-w-0 pr-2">
                    <span className="font-bold text-vt-ink">{cl.contactName}</span>
                    <div className="truncate text-[11px] text-vt-muted">{cl.outcome}</div>
                  </div>
                  <span className="shrink-0 text-[10px] font-bold text-vt-muted">{formatAgo(cl.createdAt)}</span>
                </div>
              ))
            )}
          </div>

          <div className="space-y-4">
            <div className="vt-card space-y-2.5 p-4">
              <h3 className="font-display text-sm font-bold text-vt-ink">Support Tickets ({tickets.length})</h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runSafe('create-tkt', async () => {
                    await onCreateTicket(ticketSub.trim(), ticketType, ticketVehReg.trim() || undefined);
                    setTicketSub('');
                    setTicketVehReg('');
                  });
                }}
                className="space-y-2"
              >
                <div className="grid grid-cols-2 gap-2">
                  <select
                    aria-label="Ticket Type"
                    value={ticketType}
                    onChange={(e) => setTicketType(e.target.value)}
                    className="vt-pill-input px-3 py-1.5 text-xs text-vt-ink"
                  >
                    {TICKET_TYPES.map((tt) => (
                      <option key={tt} value={tt}>
                        {tt.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label="Ticket Vehicle Reg"
                    placeholder="Vehicle Reg (optional)"
                    value={ticketVehReg}
                    onChange={(e) => setTicketVehReg(e.target.value)}
                    className="vt-pill-input px-3 py-1.5 text-xs uppercase text-vt-ink"
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    required
                    aria-label="Ticket Subject"
                    value={ticketSub}
                    onChange={(e) => setTicketSub(e.target.value)}
                    placeholder="Describe issue (e.g., Tracker offline)..."
                    className="vt-pill-input flex-1 px-3.5 py-2 text-xs text-vt-ink"
                  />
                  <button type="submit" disabled={busyKey === 'create-tkt'} className="rounded-full bg-vt-green px-4 text-xs font-bold text-white disabled:opacity-50">
                    Raise
                  </button>
                </div>
              </form>
              {tickets.length === 0 ? (
                <p className="py-3 text-center text-xs text-vt-muted">No support tickets raised yet.</p>
              ) : (
                tickets.slice(0, 8).map((tk) => (
                  <div key={tk.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-vt-surface2 px-3 py-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <span className="font-mono font-bold text-vt-green">{tk.ticketNo}</span> · <b>{tk.subject}</b>
                      <div className="text-[10px] text-vt-muted">
                        {tk.ticketType.replace(/_/g, ' ')}
                        {tk.vehicleReg ? ` · ${tk.vehicleReg}` : ''} · SLA: {tk.slaDueAt}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {onUpdateTicketStatus ? (
                        <select
                          aria-label={`Status for ${tk.ticketNo}`}
                          value={tk.status}
                          onChange={(ev) =>
                            void runSafe(`tkt-${tk.id}`, () =>
                              onUpdateTicketStatus(tk.id, ev.target.value as 'OPEN' | 'ASSIGNED' | 'RESOLVED')
                            )
                          }
                          className="rounded-full border border-vt-line bg-vt-card px-2 py-0.5 text-[10px] font-bold text-vt-ink"
                        >
                          <option value="OPEN">OPEN</option>
                          <option value="ASSIGNED">ASSIGNED</option>
                          <option value="RESOLVED">RESOLVED</option>
                        </select>
                      ) : (
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${tk.status === 'RESOLVED' ? 'bg-vt-greenSoft text-vt-green' : 'bg-vt-orangeSoft text-[#9a4600]'}`}>
                          {tk.status}
                        </span>
                      )}
                      {tk.status !== 'RESOLVED' && !onUpdateTicketStatus && onResolveTicket && (
                        <button type="button" onClick={() => void runSafe(`res-${tk.id}`, () => onResolveTicket(tk.id))} className="rounded-full bg-vt-green px-2 py-0.5 text-[10px] font-bold text-white">
                          Resolve
                        </button>
                      )}
                      {onDeleteTicket && renderDeleteButton(tk.id, tk.ticketNo, () => onDeleteTicket(tk.id))}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="vt-card space-y-2.5 p-4">
              <h3 className="flex items-center gap-1.5 font-display text-sm font-bold text-vt-ink">
                <Megaphone className="h-4 w-4 text-vt-orange" /> Broadcast Announcements ({announcements.length})
              </h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runSafe('create-ann', async () => {
                    await onCreateAnnouncement(annTitle.trim(), annBody.trim(), annScope);
                    setAnnTitle('');
                    setAnnBody('');
                  });
                }}
                className="space-y-2"
              >
                <div className="flex gap-2">
                  <input
                    required
                    aria-label="Announcement Headline"
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    placeholder="Announcement Headline *"
                    className="vt-pill-input flex-1 px-3.5 py-2 text-xs text-vt-ink"
                  />
                  <select
                    aria-label="Announcement Audience"
                    value={annScope}
                    onChange={(e) => setAnnScope(e.target.value as Announcement['targetScope'])}
                    className="vt-pill-input px-2.5 py-2 text-xs text-vt-ink"
                  >
                    <option value="ALL_TRANSPORTERS">All</option>
                    <option value="DEALERS">Dealers</option>
                    <option value="CLIENTS">Clients</option>
                  </select>
                </div>
                <textarea
                  rows={2}
                  aria-label="Announcement Body"
                  value={annBody}
                  onChange={(e) => setAnnBody(e.target.value)}
                  placeholder="Message visible to targeted dealers/users..."
                  className="w-full rounded-xl border border-vt-line bg-vt-surface2 p-2.5 text-xs text-vt-ink"
                />
                <button
                  type="submit"
                  disabled={busyKey === 'create-ann'}
                  className="w-full rounded-full bg-vt-orange py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  Push Live Announcement
                </button>
              </form>
              {announcements.length > 0 && (
                <div className="space-y-1.5 border-t border-vt-line pt-2">
                  {announcements.slice(0, 5).map((ann) => (
                    <div key={ann.id} className="flex items-start justify-between gap-2 rounded-lg bg-vt-surface2 px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-bold text-vt-ink">{ann.title}</div>
                        {ann.body && <div className="text-[11px] text-vt-muted">{ann.body}</div>}
                        <div className="mt-0.5 text-[10px] font-semibold text-vt-orange">
                          {ann.targetScope.replace(/_/g, ' ')} · {formatAgo(ann.createdAt)}
                        </div>
                      </div>
                      {onDeleteAnnouncement && renderDeleteButton(ann.id, ann.title, () => onDeleteAnnouncement(ann.id))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 6. RBAC Role & Authority Matrix */}
      {section === 'ROLES' && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {roles.map((r) => (
            <div key={r.id} className="vt-card p-4">
              <div className="flex items-center justify-between">
                <span className="font-display text-sm font-bold text-vt-ink">{r.name}</span>
                <span className="rounded-full bg-vt-greenSoft px-2 py-0.5 text-[10px] font-bold text-vt-green">{r.scope}</span>
              </div>
              <p className="mt-1 text-xs text-vt-muted">
                {r.userCount} active users · {r.authorities.length} grouped permissions
              </p>
              <div className="mt-3 flex flex-wrap gap-1">
                {r.authorities.map((a) => (
                  <span key={a} className="rounded border border-vt-line bg-vt-surface2 px-1.5 py-0.5 font-mono text-[9px] font-bold text-vt-ink">
                    {a}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 7. White-Label Live Theme Customizer */}
      {section === 'WHITELABEL' && (
        <div className="vt-card max-w-lg space-y-4 p-5">
          <div>
            <h3 className="font-display text-base font-bold text-vt-ink">White-Label Brand Customizer</h3>
            <p className="text-xs text-vt-muted">
              Default theme matches <b>vandetrack.com</b> (<code>#0e7a3d</code> + <code>#f2790d</code>). Changes persist to your tenant record.
            </p>
          </div>
          <input
            aria-label="Brand Name"
            placeholder="Brand Name"
            value={brandName}
            onChange={(e) => setBrandName(e.target.value)}
            className="vt-pill-input w-full px-4 py-2 text-sm text-vt-ink"
          />
          <input
            aria-label="Custom Domain"
            placeholder="Custom Domain (e.g. track.yourdealer.com)"
            value={brandDomain}
            onChange={(e) => setBrandDomain(e.target.value)}
            className="vt-pill-input w-full px-4 py-2 text-xs text-vt-ink"
          />
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-bold text-vt-muted">
              Primary Color ({brandPrimary})
              <input
                type="color"
                value={brandPrimary}
                onChange={(e) => setBrandPrimary(e.target.value)}
                className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-vt-line"
              />
            </label>
            <label className="text-xs font-bold text-vt-muted">
              Accent Color ({brandAccent})
              <input
                type="color"
                value={brandAccent}
                onChange={(e) => setBrandAccent(e.target.value)}
                className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-vt-line"
              />
            </label>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busyKey === 'theme-save'}
              onClick={() => {
                if (!brandName.trim()) {
                  setActionErr('Brand name cannot be empty.');
                  return;
                }
                void runSafe('theme-save', async () => {
                  await onApplyBrandPreview(brandName.trim(), brandPrimary, brandAccent, brandDomain.trim());
                });
              }}
              className="flex-1 rounded-full bg-vt-green py-2.5 text-xs font-bold text-white disabled:opacity-50"
            >
              {busyKey === 'theme-save' ? 'Saving...' : 'Save & Apply Theme'}
            </button>
            <button
              type="button"
              disabled={busyKey === 'theme-reset'}
              onClick={() => {
                setBrandName('VandeTrack');
                setBrandPrimary('#0e7a3d');
                setBrandAccent('#f2790d');
                void runSafe('theme-reset', async () => {
                  await onApplyBrandPreview('VandeTrack', '#0e7a3d', '#f2790d', brandDomain.trim());
                });
              }}
              className="rounded-full border border-vt-line px-4 py-2.5 text-xs font-bold text-vt-ink"
            >
              Reset VandeTrack
            </button>
          </div>
        </div>
      )}

      {/* 8. Phase 3: India Compliance APIs, Outbound ERP Webhooks & Launch Preflight */}
      {section === 'ENTERPRISE' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            {/* VAHAN (RC) & SARATHI (DL) */}
            <div className="vt-card space-y-3 p-4">
              <div>
                <h3 className="font-display text-sm font-bold text-vt-ink">VAHAN (RC) &amp; SARATHI (DL) Lookup</h3>
                <p className="text-[11px] text-vt-muted">
                  Queries your configured Parivahan / authorized API provider directly. Shows honest status when keys are missing.
                </p>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setVahanBusy(true);
                  setVahanResult(null);
                  try {
                    const r = await apiFetch<{ mode: string; note?: string; data?: unknown }>('/api/compliance/vahan-rc', {
                      method: 'POST',
                      body: JSON.stringify({ regNumber: vahanReg.trim() }),
                    });
                    setVahanResult({ mode: r.mode, text: r.note || 'RC verification succeeded.', data: r.data });
                  } catch (err) {
                    setVahanResult({ mode: 'ERROR', text: err instanceof Error ? err.message : 'VAHAN lookup failed' });
                  } finally {
                    setVahanBusy(false);
                  }
                }}
                className="flex gap-2"
              >
                <input
                  id="vt-vahan-reg"
                  aria-label="Vehicle Registration Number"
                  required
                  value={vahanReg}
                  onChange={(e) => setVahanReg(e.target.value)}
                  placeholder="Vehicle Reg # (e.g. RJ14 VT 1001)"
                  className="vt-pill-input flex-1 px-3 py-1.5 text-xs uppercase text-vt-ink"
                />
                <button type="submit" disabled={vahanBusy} className="rounded-full bg-vt-green px-4 py-1.5 text-xs font-bold text-white disabled:opacity-60">
                  {vahanBusy ? 'Checking...' : 'Check RC'}
                </button>
              </form>
              {vahanResult && (
                <div
                  className={`rounded-xl border px-3 py-2 text-[11px] ${
                    vahanResult.mode === 'LIVE'
                      ? 'border-vt-green/40 bg-vt-greenSoft text-vt-green'
                      : vahanResult.mode === 'ERROR'
                      ? 'border-red-300 bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300'
                      : 'border-vt-orange/30 bg-vt-orangeSoft text-[#9a4600] dark:text-[#ffb066]'
                  }`}
                >
                  <span className="mr-1.5 rounded bg-black/10 px-1.5 py-0.5 font-mono text-[9px] font-extrabold">{vahanResult.mode}</span>
                  <span>{vahanResult.text}</span>
                  {vahanResult.data != null && (
                    <pre className="mt-1.5 max-h-28 overflow-auto rounded bg-black/5 p-2 font-mono text-[10px]">
                      {JSON.stringify(vahanResult.data, null, 2)}
                    </pre>
                  )}
                </div>
              )}

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSarathiBusy(true);
                  setSarathiResult(null);
                  try {
                    const r = await apiFetch<{ mode: string; note?: string; data?: unknown }>('/api/compliance/sarathi-dl', {
                      method: 'POST',
                      body: JSON.stringify({ dlNumber: sarathiDl.trim(), dob: sarathiDob || undefined }),
                    });
                    setSarathiResult({ mode: r.mode, text: r.note || 'DL verification succeeded.', data: r.data });
                  } catch (err) {
                    setSarathiResult({ mode: 'ERROR', text: err instanceof Error ? err.message : 'SARATHI lookup failed' });
                  } finally {
                    setSarathiBusy(false);
                  }
                }}
                className="flex flex-col gap-2 border-t border-vt-line pt-3 sm:flex-row"
              >
                <input
                  id="vt-sarathi-dl"
                  aria-label="Driving License Number"
                  required
                  value={sarathiDl}
                  onChange={(e) => setSarathiDl(e.target.value)}
                  placeholder="Driving License #"
                  className="vt-pill-input flex-1 px-3 py-1.5 text-xs uppercase text-vt-ink"
                />
                <input
                  id="vt-sarathi-dob"
                  aria-label="Driver Date of Birth (optional)"
                  type="date"
                  value={sarathiDob}
                  onChange={(e) => setSarathiDob(e.target.value)}
                  className="vt-pill-input px-3 py-1.5 text-xs text-vt-ink sm:w-36"
                  title="Optional DOB (required by some Parivahan providers)"
                />
                <button type="submit" disabled={sarathiBusy} className="rounded-full bg-vt-orange px-4 py-1.5 text-xs font-bold text-white disabled:opacity-60">
                  {sarathiBusy ? 'Checking...' : 'Check DL'}
                </button>
              </form>
              {sarathiResult && (
                <div
                  className={`rounded-xl border px-3 py-2 text-[11px] ${
                    sarathiResult.mode === 'LIVE'
                      ? 'border-vt-green/40 bg-vt-greenSoft text-vt-green'
                      : sarathiResult.mode === 'ERROR'
                      ? 'border-red-300 bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300'
                      : 'border-vt-orange/30 bg-vt-orangeSoft text-[#9a4600] dark:text-[#ffb066]'
                  }`}
                >
                  <span className="mr-1.5 rounded bg-black/10 px-1.5 py-0.5 font-mono text-[9px] font-extrabold">{sarathiResult.mode}</span>
                  <span>{sarathiResult.text}</span>
                  {sarathiResult.data != null && (
                    <pre className="mt-1.5 max-h-28 overflow-auto rounded bg-black/5 p-2 font-mono text-[10px]">
                      {JSON.stringify(sarathiResult.data, null, 2)}
                    </pre>
                  )}
                </div>
              )}
            </div>

            {/* Outbound ERP Webhooks */}
            <div className="vt-card space-y-3 p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-vt-ink">Open REST Outbound Webhooks (HMAC-SHA256)</h3>
                  <p className="text-[11px] text-vt-muted">
                    SSRF-protected delivery signed with <code>X-VandeTrack-Signature</code>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadEnterpriseData()}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink"
                  title="Refresh webhooks"
                  aria-label="Refresh webhooks"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${whLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setWhError('');
                  setWhMsg('');
                  if (whEvents.length === 0) {
                    setWhError('Select at least one webhook event.');
                    return;
                  }
                  try {
                    const created = await apiFetch<typeof webhooks[number]>('/api/integrations/webhooks', {
                      method: 'POST',
                      body: JSON.stringify({
                        name: whName.trim(),
                        url: whUrl.trim(),
                        secret: whSecret.trim() || undefined,
                        events: whEvents,
                      }),
                    });
                    setWebhooks((prev) => [created, ...prev]);
                    setWhName('');
                    setWhUrl('');
                    setWhSecret('');
                    setWhMsg(`Webhook "${created.name}" registered.`);
                  } catch (err) {
                    setWhError(err instanceof Error ? err.message : 'Failed to register webhook');
                  }
                }}
                className="space-y-2"
              >
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input id="vt-wh-name" aria-label="Webhook Name" required placeholder="Name (e.g., ERP Sync)" value={whName} onChange={(e) => setWhName(e.target.value)} className="vt-pill-input px-3 py-1.5 text-xs text-vt-ink sm:w-36" />
                  <input id="vt-wh-url" aria-label="Webhook URL" required type="url" placeholder="https://example.com/hook" value={whUrl} onChange={(e) => setWhUrl(e.target.value)} className="vt-pill-input flex-1 px-3 py-1.5 text-xs text-vt-ink" />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <input id="vt-wh-secret" aria-label="Optional HMAC Secret" minLength={8} placeholder="Optional HMAC secret (min 8 chars, auto-generated if blank)" value={whSecret} onChange={(e) => setWhSecret(e.target.value)} className="vt-pill-input flex-1 px-3 py-1.5 font-mono text-xs text-vt-ink" />
                  <button type="submit" className="rounded-full bg-vt-green px-4 py-1.5 text-xs font-bold text-white">
                    Add Webhook
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="font-bold text-vt-muted">Events:</span>
                  {(['position', 'alert', 'vehicle'] as const).map((ev) => (
                    <label key={ev} className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-vt-line bg-vt-surface2 px-2.5 py-0.5 font-semibold text-vt-ink">
                      <input
                        type="checkbox"
                        checked={whEvents.includes(ev)}
                        onChange={(e) =>
                          setWhEvents((prev) =>
                            e.target.checked ? [...new Set([...prev, ev])] : prev.filter((x) => x !== ev)
                          )
                        }
                        className="accent-[#0e7a3d]"
                      />
                      {ev}
                    </label>
                  ))}
                </div>
              </form>

              {whError && <p className="text-xs font-semibold text-red-600">{whError}</p>}
              {whMsg && <p className="text-xs font-semibold text-vt-green">{whMsg}</p>}

              {webhooks.length === 0 ? (
                <p className="text-xs text-vt-muted">{whLoading ? 'Loading webhooks...' : 'No outbound webhooks registered yet.'}</p>
              ) : (
                <div className="space-y-2">
                  {webhooks.map((w) => (
                    <div key={w.id} className={`rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2.5 text-xs ${w.enabled ? '' : 'opacity-60'}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-vt-ink">
                            {w.name} <span className="font-mono text-[10px] text-vt-muted">({w.secretPreview})</span>
                          </div>
                          <div className="truncate text-[10px] text-vt-muted">{w.url}</div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={whTestingId === w.id}
                            onClick={async () => {
                              setWhTestingId(w.id);
                              setWhError('');
                              setWhMsg('');
                              try {
                                const res = await apiFetch<{ ok: boolean; status: number; detail: string; lastStatus: number | null; lastTriggeredAt: string }>(
                                  `/api/integrations/webhooks/${w.id}/test`,
                                  { method: 'POST' }
                                );
                                setWebhooks((prev) =>
                                  prev.map((x) => (x.id === w.id ? { ...x, lastStatus: res.lastStatus, lastTriggeredAt: res.lastTriggeredAt } : x))
                                );
                                if (res.ok) setWhMsg(`Ping OK: ${w.name} — ${res.detail}`);
                                else setWhError(`Ping failed: ${w.name} — ${res.detail}`);
                              } catch (err) {
                                setWhError(err instanceof Error ? err.message : 'Test ping failed');
                              } finally {
                                setWhTestingId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-full bg-vt-orangeSoft px-2.5 py-1 text-[10px] font-bold text-[#9a4600] hover:opacity-90 disabled:opacity-60"
                            title="Send HMAC-signed test ping"
                          >
                            <Send className="h-3 w-3" /> {whTestingId === w.id ? 'Pinging...' : 'Test'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const updated = await apiFetch<typeof w>(`/api/integrations/webhooks/${w.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ enabled: !w.enabled }),
                                });
                                setWebhooks((prev) => prev.map((x) => (x.id === w.id ? updated : x)));
                              } catch (err) {
                                setWhError(err instanceof Error ? err.message : 'Failed to toggle webhook');
                              }
                            }}
                            className={`rounded-full px-2 py-1 text-[10px] font-bold ${
                              w.enabled ? 'bg-vt-green text-white' : 'border border-vt-line bg-vt-card text-vt-muted'
                            }`}
                          >
                            {w.enabled ? 'ON' : 'OFF'}
                          </button>
                          {renderDeleteButton(w.id, `webhook ${w.name}`, async () => {
                            await apiFetch(`/api/integrations/webhooks/${w.id}`, { method: 'DELETE' });
                            setWebhooks((prev) => prev.filter((x) => x.id !== w.id));
                            setWhMsg(`Webhook "${w.name}" deleted.`);
                          })}
                        </div>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                        {w.events.map((ev) => (
                          <span key={ev} className="rounded bg-vt-greenSoft px-1.5 py-0.5 font-bold uppercase text-vt-green">
                            {ev}
                          </span>
                        ))}
                        {w.lastStatus != null && (
                          <span
                            className={`ml-auto rounded px-1.5 py-0.5 font-mono font-bold ${
                              w.lastStatus >= 200 && w.lastStatus < 300
                                ? 'bg-vt-greenSoft text-vt-green'
                                : 'bg-red-100 text-red-700'
                            }`}
                          >
                            HTTP {w.lastStatus || 'ERR'}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Production Launch Preflight */}
          <div className="vt-card space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-vt-ink">Production Launch Preflight</h3>
                <p className="text-[11px] text-vt-muted">Secret-safe live check of env vars, database RLS, routing &amp; integrations.</p>
              </div>
              <div className="flex items-center gap-1.5">
                {preflight && (
                  <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${preflight.productionReady ? 'bg-vt-greenSoft text-vt-green' : 'bg-vt-orangeSoft text-[#9a4600]'}`}>
                    {preflight.env.toUpperCase()} · Core {preflight.requiredReady}/{preflight.requiredTotal} · Opt {preflight.optionalReady}/{preflight.optionalTotal}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void loadEnterpriseData()}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink"
                  title="Re-run preflight checks"
                  aria-label="Refresh preflight"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${pfLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {pfError && (
              <div className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:bg-red-950/30 dark:text-red-300">
                {pfError}
              </div>
            )}

            {preflight?.postgresRls && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <Database className={`h-4 w-4 shrink-0 ${preflight.postgresRls.enabled && !preflight.postgresRls.error ? 'text-vt-green' : 'text-vt-orange'}`} />
                  <div>
                    <div className="font-bold text-vt-ink">PostgreSQL Row-Level Security (RLS)</div>
                    <div className="text-[10px] text-vt-muted">
                      {preflight.postgresRls.enabled
                        ? preflight.postgresRls.error || `${preflight.postgresRls.rlsTables.length} tables · ${preflight.postgresRls.policiesCount} policies active`
                        : 'DATABASE_URL unset — running on local JSON disk store (dev only)'}
                    </div>
                  </div>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${preflight.postgresRls.enabled && !preflight.postgresRls.error ? 'bg-vt-greenSoft text-vt-green' : 'bg-vt-orangeSoft text-[#9a4600]'}`}>
                  {preflight.postgresRls.enabled && !preflight.postgresRls.error ? 'ACTIVE' : 'DEV STORE'}
                </span>
              </div>
            )}

            {preflight && !preflight.productionReady && (
              <button
                type="button"
                onClick={async () => {
                  const missing = preflight.items
                    .filter((i) => !i.ready && i.envKey)
                    .map((i) => `${i.envKey}=`)
                    .join('\n');
                  try {
                    await navigator.clipboard?.writeText(missing);
                    setCopiedEnv(true);
                    setTimeout(() => setCopiedEnv(false), 1800);
                  } catch {
                    setPfError('Clipboard unavailable in this browser context.');
                  }
                }}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-vt-line bg-vt-surface2 py-1.5 text-[11px] font-bold text-vt-ink hover:border-vt-green"
              >
                <Copy className="h-3.5 w-3.5" /> {copiedEnv ? 'Copied Missing .env Keys!' : 'Copy Missing .env Keys Template'}
              </button>
            )}

            <div className="max-h-[460px] space-y-1.5 overflow-y-auto pr-0.5">
              {pfLoading && !preflight ? (
                <p className="py-6 text-center text-xs text-vt-muted">Running launch preflight checks...</p>
              ) : (
                (preflight?.items || []).map((it) => (
                  <div key={it.key} className="flex items-start justify-between gap-2 rounded-lg border border-vt-line bg-vt-surface2 px-3 py-2 text-xs">
                    <div className="flex min-w-0 items-start gap-2">
                      {it.ready ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-vt-green" />
                      ) : (
                        <XCircle className={`mt-0.5 h-4 w-4 shrink-0 ${it.required ? 'text-red-600' : 'text-vt-muted'}`} />
                      )}
                      <div className="min-w-0">
                        <div className="font-medium text-vt-ink">{it.label}</div>
                        {!it.ready && it.hint && <div className="mt-0.5 text-[10px] text-vt-muted">{it.hint}</div>}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-0.5">
                      <span className={`text-[9px] font-bold uppercase ${it.required ? 'text-red-600' : 'text-vt-muted'}`}>
                        {it.required ? 'Required' : 'Optional'}
                      </span>
                      {it.envKey && (
                        <code className="rounded border border-vt-line bg-vt-card px-1.5 py-0.5 text-[9px] text-vt-muted">{it.envKey}</code>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
