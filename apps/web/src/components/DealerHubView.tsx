'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Car,
  CheckCircle2,
  ChevronDown,
  Coins,
  Copy,
  Database,
  Download,
  FileText,
  GitBranch,
  Globe,
  Lock,
  Mail,
  MapPin,
  Megaphone,
  Palette,
  PauseCircle,
  Pencil,
  PhoneCall,
  PlayCircle,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  Shield,
  ShieldCheck,
  TicketCheck,
  Trash2,
  Users,
  Wallet,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { exportTextFile } from '@/lib/nativeBridge';
import {
  isValidEmail,
  isValidIndianDl,
  isValidIndianPhone,
  isValidIndianReg,
  isValidRtoCode,
  sanitizePhoneInput,
} from '@/lib/validation';
import {
  contrastRatioWithWhite,
  darkenHex,
  DEFAULT_BRAND_ACCENT,
  DEFAULT_BRAND_PRIMARY,
  isValidHexColor,
} from '@/lib/theme';
import type {
  Announcement,
  AuthorityMeta,
  CallLog,
  CoinTransaction,
  EnquiryLead,
  FitmentCertificate,
  Invoice,
  JobSheet,
  RoleDefinition,
  SafeUserRecord,
  SupportTicket,
  Tenant,
  Vehicle,
} from '@/lib/types';
import { formatAgo, formatInr } from '@/lib/format';

interface DealerHubViewProps {
  tenants: Tenant[];
  vehicles?: Vehicle[];
  coinTransactions: CoinTransaction[];
  invoices: Invoice[];
  jobSheets: JobSheet[];
  fitmentCertificates: FitmentCertificate[];
  enquiries: EnquiryLead[];
  tickets: SupportTicket[];
  callLogs: CallLog[];
  announcements: Announcement[];
  roles: RoleDefinition[];
  users?: SafeUserRecord[];
  authorityCatalog?: AuthorityMeta[];
  currentUserId?: string;
  canManageRoles?: boolean;
  canManageTenants?: boolean;
  onCreateTenant?: (payload: Record<string, unknown>) => Promise<void>;
  onUpdateTenant?: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onDeleteTenant?: (id: string) => Promise<void>;
  onCreateRole?: (payload: {
    name: string;
    scope: 'ADMIN' | 'TRANSPORTER' | 'USER' | 'TECHNICIAN' | 'SUPPORT';
    description?: string;
    authorities: string[];
  }) => Promise<void>;
  onUpdateRole?: (
    id: string,
    payload: {
      name?: string;
      scope?: 'ADMIN' | 'TRANSPORTER' | 'USER' | 'TECHNICIAN' | 'SUPPORT';
      description?: string;
      authorities?: string[];
    }
  ) => Promise<void>;
  onDeleteRole?: (id: string) => Promise<void>;
  onAssignUserRole?: (userId: string, roleId: string) => Promise<void>;
  onTransferCoins: (toTenantId: string, amount: number, note: string) => Promise<void>;
  onRechargeWallet?: (amountInr: number) => Promise<void>;
  onCreateInvoice: (payload: {
    tenantId?: string;
    tenantName: string;
    targetRef: string;
    subtotalInr: number;
    gstPct: number;
    gstMode?: 'CGST_SGST' | 'IGST';
    buyerGstin?: string;
    dueDate?: string;
    status: 'PAID' | 'PENDING' | 'PARTIAL';
    paymentMode: 'RAZORPAY_UPI' | 'CARD' | 'NEFT' | 'CASH_TECH' | 'PENDING';
  }) => Promise<void>;
  onUpdateInvoice?: (
    id: string,
    status: 'PAID' | 'PENDING' | 'PARTIAL',
    paymentMode?: 'RAZORPAY_UPI' | 'CARD' | 'NEFT' | 'CASH_TECH' | 'PENDING'
  ) => Promise<void>;
  onDeleteInvoice?: (id: string) => Promise<void>;
  onCreateJobSheet: (payload: Record<string, unknown>) => Promise<void>;
  onUpdateJobStatus?: (id: string, status: JobSheet['status']) => Promise<void>;
  onCompleteJob: (id: string) => Promise<void>;
  onDeleteJobSheet?: (id: string) => Promise<void>;
  onCreateCert: (payload: Record<string, unknown>) => Promise<FitmentCertificate | void>;
  onDeleteCert?: (id: string) => Promise<void>;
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
  vehicles = [],
  coinTransactions,
  invoices,
  jobSheets,
  fitmentCertificates,
  enquiries,
  tickets,
  callLogs,
  announcements,
  roles,
  users = [],
  authorityCatalog = [],
  currentUserId,
  canManageRoles = false,
  canManageTenants = false,
  onCreateTenant,
  onUpdateTenant,
  onDeleteTenant,
  onCreateRole,
  onUpdateRole,
  onDeleteRole,
  onAssignUserRole,
  onTransferCoins,
  onRechargeWallet,
  onCreateInvoice,
  onUpdateInvoice,
  onDeleteInvoice,
  onCreateJobSheet,
  onUpdateJobStatus,
  onCompleteJob,
  onDeleteJobSheet,
  onCreateCert,
  onDeleteCert,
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

  // Hierarchy filter & Organization Create/Edit modal states
  const [tenantSearch, setTenantSearch] = useState('');
  const [tenantTypeFilter, setTenantTypeFilter] = useState<string>('ALL');
  const [tenantStatusFilter, setTenantStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SUSPENDED'>('ALL');
  const [tenantModalOpen, setTenantModalOpen] = useState(false);
  const [editingTenantId, setEditingTenantId] = useState<string | null>(null);
  const [tFormName, setTFormName] = useState('');
  const [tFormType, setTFormType] = useState<'MASTER_RESELLER' | 'RESELLER' | 'DEALER' | 'SUB_DEALER' | 'CLIENT' | 'PERSONAL'>('DEALER');
  const [tFormParentId, setTFormParentId] = useState('');
  const [tFormUsername, setTFormUsername] = useState('');
  const [tFormPassword, setTFormPassword] = useState('');
  const [tFormContactName, setTFormContactName] = useState('');
  const [tFormPhone, setTFormPhone] = useState('');
  const [tFormEmail, setTFormEmail] = useState('');
  const [tFormCity, setTFormCity] = useState('');
  const [tFormState, setTFormState] = useState('');
  const [tFormGstin, setTFormGstin] = useState('');
  const [tFormDomain, setTFormDomain] = useState('');
  const [tFormHistoryDays, setTFormHistoryDays] = useState(180);
  const [tFormPoiRadius, setTFormPoiRadius] = useState(3000);
  const [tFormStatus, setTFormStatus] = useState<'ACTIVE' | 'SUSPENDED'>('ACTIVE');
  const [tFormSubStart, setTFormSubStart] = useState('');
  const [tFormSubDue, setTFormSubDue] = useState('');

  const todayIsoDate = () => new Date().toISOString().slice(0, 10);
  const nextYearIsoDate = () => new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10);

  const openCreateTenantModal = () => {
    setActionErr('');
    setEditingTenantId(null);
    setTFormName('');
    setTFormType('DEALER');
    setTFormParentId(tenants[0]?.id || '');
    setTFormUsername('');
    setTFormPassword('');
    setTFormContactName('');
    setTFormPhone('');
    setTFormEmail('');
    setTFormCity('');
    setTFormState('');
    setTFormGstin('');
    setTFormDomain('');
    setTFormHistoryDays(180);
    setTFormPoiRadius(3000);
    setTFormStatus('ACTIVE');
    setTFormSubStart(todayIsoDate());
    setTFormSubDue(nextYearIsoDate());
    setTenantModalOpen(true);
  };

  const openEditTenantModal = (t: Tenant) => {
    setActionErr('');
    setEditingTenantId(t.id);
    setTFormName(t.name);
    const editableType = (
      ['MASTER_RESELLER', 'RESELLER', 'DEALER', 'SUB_DEALER', 'CLIENT', 'PERSONAL'].includes(t.type)
        ? t.type
        : 'DEALER'
    ) as typeof tFormType;
    setTFormType(editableType);
    setTFormParentId(t.parentId || '');
    setTFormUsername(t.username || '');
    setTFormPassword('');
    setTFormContactName('');
    setTFormPhone(sanitizePhoneInput(t.phone || ''));
    setTFormEmail(t.email || '');
    setTFormCity(t.city || '');
    setTFormState(t.state || '');
    setTFormGstin(t.gstin || '');
    setTFormDomain(t.customDomain || '');
    setTFormHistoryDays(t.dataRestrictionDays || 180);
    setTFormPoiRadius(t.nearestPoiRadiusM || 3000);
    setTFormStatus(t.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE');
    setTFormSubStart(t.subscriptionStartDate || '');
    setTFormSubDue(t.subscriptionDueDate || '');
    setTenantModalOpen(true);
  };

  // Coins & Invoices states
  const [walletActionTab, setWalletActionTab] = useState<'COINS' | 'ALERT_WALLET'>('COINS');
  const [coinTarget, setCoinTarget] = useState('');
  const [coinAmount, setCoinAmount] = useState(25);
  const [coinNote, setCoinNote] = useState('Dealer Credit Allocation');
  const [walletTopupAmt, setWalletTopupAmt] = useState(500);
  const [showAllLedger, setShowAllLedger] = useState(false);
  const [ledgerFilter, setLedgerFilter] = useState<'ALL' | 'COIN' | 'ALERT_INR'>('ALL');
  const [ledgerSearch, setLedgerSearch] = useState('');

  const [invTenantId, setInvTenantId] = useState('');
  const [invTenant, setInvTenant] = useState('');
  const [invBuyerGstin, setInvBuyerGstin] = useState('');
  const [invRef, setInvRef] = useState('Annual GPS Subscription / Coins');
  const [invAmount, setInvAmount] = useState(2500);
  const [invGstPct, setInvGstPct] = useState(18);
  const [invGstMode, setInvGstMode] = useState<'CGST_SGST' | 'IGST'>('CGST_SGST');
  const [invDueDate, setInvDueDate] = useState(() => new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10));
  const [invStatus, setInvStatus] = useState<'PENDING' | 'PARTIAL' | 'PAID'>('PENDING');
  const [invMode, setInvMode] = useState<'PENDING' | 'RAZORPAY_UPI' | 'CARD' | 'NEFT' | 'CASH_TECH'>('PENDING');
  const [invSearch, setInvSearch] = useState('');
  const [invStatusFilter, setInvStatusFilter] = useState<'ALL' | 'PAID' | 'PENDING' | 'PARTIAL'>('ALL');
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);

  // JobSheets states
  const [jobFilter, setJobFilter] = useState<'ALL' | 'PENDING' | 'IN_PROGRESS' | 'COMPLETED'>('ALL');
  const [jobSearch, setJobSearch] = useState('');
  const [jobReg, setJobReg] = useState('');
  const [jobType, setJobType] = useState<string>('NEW_INSTALLATION');
  const [jobTech, setJobTech] = useState('');
  const [jobPhone, setJobPhone] = useState('');
  const [jobCity, setJobCity] = useState('');
  const [jobScheduledAt, setJobScheduledAt] = useState(() => new Date().toISOString().slice(0, 10));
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
  const [selectedCertCopy, setSelectedCertCopy] = useState<'DEALER' | 'CUSTOMER' | 'DEPARTMENT'>('DEALER');
  const [certSearch, setCertSearch] = useState('');

  // CRM states
  const [ticketSub, setTicketSub] = useState('');
  const [ticketType, setTicketType] = useState<string>('VEHICLE_OFFLINE');
  const [ticketVehReg, setTicketVehReg] = useState('');
  const [ticketSearch, setTicketSearch] = useState('');
  const [ticketStatusFilter, setTicketStatusFilter] = useState<'ALL' | 'OPEN' | 'ASSIGNED' | 'RESOLVED'>('ALL');
  const [enqName, setEnqName] = useState('');
  const [enqCompany, setEnqCompany] = useState('');
  const [enqPhone, setEnqPhone] = useState('');
  const [enqCity, setEnqCity] = useState('');
  const [enqVehCount, setEnqVehCount] = useState(5);
  const [enqSearch, setEnqSearch] = useState('');
  const [enqStageFilter, setEnqStageFilter] = useState<string>('ALL');
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annScope, setAnnScope] = useState<Announcement['targetScope']>('ALL_TRANSPORTERS');
  const [pfFilter, setPfFilter] = useState<'ALL' | 'REQUIRED' | 'OPTIONAL' | 'MISSING' | 'READY'>('ALL');

  // RBAC Roles & Permissions states
  const [roleSearch, setRoleSearch] = useState('');
  const [roleScopeFilter, setRoleScopeFilter] = useState<'ALL' | 'ADMIN' | 'TRANSPORTER' | 'USER' | 'TECHNICIAN' | 'SUPPORT'>('ALL');
  const [expandedRoleIds, setExpandedRoleIds] = useState<Record<string, boolean>>({});
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [roleFormName, setRoleFormName] = useState('');
  const [roleFormScope, setRoleFormScope] = useState<'ADMIN' | 'TRANSPORTER' | 'USER' | 'TECHNICIAN' | 'SUPPORT'>('USER');
  const [roleFormDesc, setRoleFormDesc] = useState('');
  const [roleFormAuths, setRoleFormAuths] = useState<string[]>([]);
  const [permSearch, setPermSearch] = useState('');

  const authorityMap = useMemo(() => {
    const map = new Map<string, AuthorityMeta>();
    for (const a of authorityCatalog) map.set(a.code, a);
    return map;
  }, [authorityCatalog]);

  const authorityGroups = useMemo(() => {
    const grouped = new Map<string, AuthorityMeta[]>();
    const q = permSearch.trim().toLowerCase();
    for (const item of authorityCatalog) {
      if (
        q &&
        !item.label.toLowerCase().includes(q) &&
        !item.code.toLowerCase().includes(q) &&
        !item.description.toLowerCase().includes(q) &&
        !item.category.toLowerCase().includes(q)
      ) {
        continue;
      }
      const arr = grouped.get(item.category) || [];
      arr.push(item);
      grouped.set(item.category, arr);
    }
    return Array.from(grouped.entries());
  }, [authorityCatalog, permSearch]);

  const formatAuthorityLabel = (code: string) => {
    const meta = authorityMap.get(code);
    if (meta) return meta.label;
    return code
      .replace(/_AUTHORITY$/i, '')
      .replace(/SCHEDULAR/gi, 'Scheduler')
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const openCreateRoleModal = (cloneFrom?: RoleDefinition) => {
    setActionErr('');
    setEditingRoleId(null);
    setRoleFormName(cloneFrom ? `${cloneFrom.name} Copy` : '');
    const nextScope = (cloneFrom?.scope === 'ADMIN' ? 'USER' : cloneFrom?.scope || 'USER') as
      | 'ADMIN'
      | 'TRANSPORTER'
      | 'USER'
      | 'TECHNICIAN'
      | 'SUPPORT';
    setRoleFormScope(nextScope);
    setRoleFormDesc(cloneFrom?.description || '');
    const baseAuths = cloneFrom
      ? cloneFrom.authorities.filter((a) => (nextScope !== 'ADMIN' ? a !== 'ALL_AUTHORITIES' : true))
      : ['WEB_NOTIFICATIONS_AUTHORITY'];
    setRoleFormAuths(baseAuths.length > 0 ? baseAuths : ['WEB_NOTIFICATIONS_AUTHORITY']);
    setPermSearch('');
    setRoleModalOpen(true);
  };

  const openEditRoleModal = (r: RoleDefinition) => {
    setActionErr('');
    setEditingRoleId(r.id);
    setRoleFormName(r.name);
    setRoleFormScope(
      (['ADMIN', 'TRANSPORTER', 'USER', 'TECHNICIAN', 'SUPPORT'].includes(r.scope) ? r.scope : 'USER') as
        | 'ADMIN'
        | 'TRANSPORTER'
        | 'USER'
        | 'TECHNICIAN'
        | 'SUPPORT'
    );
    setRoleFormDesc(r.description || '');
    setRoleFormAuths([...r.authorities]);
    setPermSearch('');
    setRoleModalOpen(true);
  };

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
    if (tenantTypeFilter !== 'ALL' && t.type !== tenantTypeFilter) return false;
    if (tenantStatusFilter !== 'ALL' && t.status !== tenantStatusFilter) return false;
    const q = tenantSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      t.name.toLowerCase().includes(q) ||
      t.city.toLowerCase().includes(q) ||
      t.state.toLowerCase().includes(q) ||
      t.type.toLowerCase().includes(q) ||
      (t.email || '').toLowerCase().includes(q) ||
      (t.phone || '').toLowerCase().includes(q) ||
      (t.gstin || '').toLowerCase().includes(q) ||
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
                active ? 'bg-vt-green text-white shadow-sm' : 'border border-vt-line bg-vt-card text-vt-muted hover:text-vt-ink'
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

      {/* 1. Multi-Tier Hierarchy (Live vehicle counts, hierarchy breadcrumbs, filters & full CRUD) */}
      {section === 'HIERARCHY' && (() => {
        const TIER_BADGE: Record<string, string> = {
          SUPER_ADMIN: 'bg-vt-greenSoft text-vt-green border-emerald-200 dark:border-emerald-800/60',
          MASTER_RESELLER: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
          RESELLER: 'bg-vt-orangeSoft text-[#b45309] border-orange-200 dark:text-amber-300 dark:border-orange-800/60',
          DEALER: 'bg-blue-50 text-[#1976d2] border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/60',
          SUB_DEALER: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800/60',
          CLIENT: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800/60',
          PERSONAL: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800/60',
        };
        const tenantById = new Map(tenants.map((x) => [x.id, x]));
        const activeCount = tenants.filter((t) => t.status === 'ACTIVE').length;
        const suspendedCount = tenants.length - activeCount;
        const partnerCount = tenants.filter((t) =>
          ['MASTER_RESELLER', 'RESELLER', 'DEALER', 'SUB_DEALER'].includes(t.type)
        ).length;
        const clientCount = tenants.filter((t) => t.type === 'CLIENT' || t.type === 'PERSONAL').length;
        const totalDirectVehicles = tenants.reduce((s, t) => s + (t.vehicleCount || 0), 0);
        const totalCoins = tenants.reduce((s, t) => s + (t.coinBalance || 0), 0);
        const totalWallets = tenants.reduce((s, t) => s + (t.alertWalletInr || 0), 0);
        const availableTypes = Array.from(new Set(tenants.map((t) => t.type)));
        const editingTenantObj = editingTenantId ? tenantById.get(editingTenantId) || null : null;
        const isEditingRoot = Boolean(
          editingTenantObj && (editingTenantObj.id === 't-root' || editingTenantObj.type === 'SUPER_ADMIN')
        );

        return (
          <div className="space-y-4">
            {/* 4-Card KPI Summary Strip */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Organizations</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-vt-ink">
                    {tenants.length}
                  </div>
                  <div className="text-[10.5px] font-medium text-vt-muted">
                    <span className="font-bold text-vt-green">{activeCount} active</span>
                    {suspendedCount > 0 && <span className="text-red-600 dark:text-red-400"> · {suspendedCount} suspended</span>}
                  </div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-vt-greenSoft text-vt-green">
                  <Building2 className="h-5 w-5" />
                </span>
              </div>

              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Channel Network</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-vt-orange">
                    {partnerCount}
                  </div>
                  <div className="text-[10.5px] font-medium text-vt-muted">
                    Resellers/Dealers · {clientCount} direct client{clientCount === 1 ? '' : 's'}
                  </div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-vt-orangeSoft text-vt-orange">
                  <GitBranch className="h-5 w-5" />
                </span>
              </div>

              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Live Fleet Vehicles</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-[#1976d2] dark:text-blue-400">
                    {totalDirectVehicles}
                  </div>
                  <div className="text-[10.5px] font-medium text-vt-muted">Reconciled live across all orgs</div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-[#1976d2] dark:bg-blue-950/40 dark:text-blue-400">
                  <Car className="h-5 w-5" />
                </span>
              </div>

              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Network Balances</div>
                  <div className="mt-1 font-display text-xl font-extrabold tabular-nums text-vt-green">
                    {totalCoins.toLocaleString('en-IN')} <span className="text-xs font-bold">Coins</span>
                  </div>
                  <div className="text-[10.5px] font-semibold text-vt-muted">
                    Alert Wallets: {formatInr(totalWallets)}
                  </div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-vt-green dark:bg-emerald-950/40">
                  <Coins className="h-5 w-5" />
                </span>
              </div>
            </div>

            {/* Search, Tier Filter, Status Filter & + Add Partner Toolbar */}
            <div className="vt-card flex flex-col gap-2.5 p-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-1 items-center gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 focus-within:border-vt-green lg:max-w-sm">
                <Search className="h-4 w-4 shrink-0 text-vt-muted" />
                <input
                  type="text"
                  aria-label="Search tenants"
                  placeholder="Search reseller, dealer, city, email, GSTIN or domain..."
                  value={tenantSearch}
                  onChange={(e) => setTenantSearch(e.target.value)}
                  className="w-full bg-transparent text-xs font-medium text-vt-ink placeholder:text-vt-muted focus:outline-none"
                />
                {tenantSearch && (
                  <button type="button" onClick={() => setTenantSearch('')} aria-label="Clear tenant search">
                    <X className="h-3.5 w-3.5 text-vt-muted hover:text-vt-ink" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {['ALL', ...availableTypes].map((tp) => (
                  <button
                    key={tp}
                    type="button"
                    onClick={() => setTenantTypeFilter(tp)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
                      tenantTypeFilter === tp
                        ? 'bg-vt-green text-white shadow-xs'
                        : 'border border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink'
                    }`}
                  >
                    {tp === 'ALL' ? 'All Tiers' : tp.replace(/_/g, ' ')}
                  </button>
                ))}

                <div className="relative">
                  <select
                    aria-label="Filter organization status"
                    value={tenantStatusFilter}
                    onChange={(e) => setTenantStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'SUSPENDED')}
                    className="cursor-pointer appearance-none rounded-full border border-vt-line bg-vt-surface2 py-1 pl-3 pr-7 text-[11px] font-bold text-vt-ink focus:border-vt-green focus:outline-none"
                  >
                    <option value="ALL">All Status</option>
                    <option value="ACTIVE">Active</option>
                    <option value="SUSPENDED">Suspended</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-vt-muted" />
                </div>

                {canManageTenants && onCreateTenant && (
                  <button
                    type="button"
                    onClick={openCreateTenantModal}
                    className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-vt-green px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-vt-green2 sm:ml-1"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Partner / Client
                  </button>
                )}
              </div>
            </div>

            {/* Organization Cards Grid */}
            {filteredTenants.length === 0 ? (
              <div className="vt-card p-10 text-center text-xs font-medium text-vt-muted">
                No matching reseller, dealer, or client organizations found.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
                {filteredTenants.map((t) => {
                  const isRoot = t.id === 't-root' || t.type === 'SUPER_ADMIN';
                  const parentOrg = t.parentId ? tenantById.get(t.parentId) : null;
                  const tierCls = TIER_BADGE[t.type] || 'bg-vt-surface2 text-vt-muted border-vt-line';
                  const isSuspended = t.status === 'SUSPENDED';
                  const networkVeh = t.totalHierarchyVehicles ?? t.vehicleCount;
                  const hasNetworkExtra = networkVeh > t.vehicleCount;

                  return (
                    <div
                      key={t.id}
                      className={`vt-card flex flex-col justify-between p-4 transition hover:shadow-md ${
                        isSuspended
                          ? 'border-red-200/80 opacity-85 dark:border-red-900/60'
                          : 'hover:border-vt-green/40'
                      }`}
                    >
                      <div>
                        {/* Header Row: Tier Badge + Status + Coins */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${tierCls}`}>
                              {t.type.replace(/_/g, ' ')}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9.5px] font-extrabold ${
                                isSuspended
                                  ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                  : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                              }`}
                            >
                              <span className={`h-1.5 w-1.5 rounded-full ${isSuspended ? 'bg-red-500' : 'bg-emerald-500'}`} />
                              {t.status}
                            </span>
                          </div>
                          <span className="inline-flex items-center gap-1 rounded-full bg-vt-orangeSoft px-2.5 py-0.5 font-display text-[11px] font-extrabold tabular-nums text-[#b45309] dark:text-amber-300">
                            <Coins className="h-3 w-3" /> {t.coinBalance.toLocaleString('en-IN')}
                          </span>
                        </div>

                        {/* Org Name + Hierarchy Parent Breadcrumb */}
                        <h3 className="mt-2.5 font-display text-sm font-bold text-vt-ink">{t.name}</h3>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-vt-muted">
                          <span className="inline-flex items-center gap-1">
                            <GitBranch className="h-3 w-3 text-vt-green" />
                            {parentOrg ? `Under ${parentOrg.name}` : 'Root HQ'}
                          </span>
                          {(t.subTenantCount ?? 0) > 0 && (
                            <span className="rounded-full bg-vt-surface2 px-1.5 py-0.2 text-[10px] font-bold text-vt-ink ring-1 ring-vt-line">
                              {t.subTenantCount} sub-org{t.subTenantCount === 1 ? '' : 's'}
                            </span>
                          )}
                        </div>

                        {/* Location, Domain, Email & GSTIN */}
                        <div className="mt-2 space-y-1 text-[11px] text-vt-muted">
                          <div className="flex items-center gap-1.5 truncate">
                            <MapPin className="h-3 w-3 shrink-0 text-vt-orange" />
                            <span className="truncate">
                              {[t.city, t.state].filter(Boolean).join(', ') || 'Location not set'}
                              {t.customDomain ? ` · ${t.customDomain}` : ''}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 truncate">
                            <Mail className="h-3 w-3 shrink-0 text-vt-muted" />
                            <span className="truncate">{t.email || '—'}</span>
                            {t.gstin && (
                              <span className="ml-auto shrink-0 rounded bg-vt-surface2 px-1.5 py-0.2 font-mono text-[9.5px] font-bold text-vt-ink">
                                GST: {t.gstin}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Live 2x2 Metrics Grid */}
                        <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-vt-line bg-vt-surface2 p-2.5 text-[11px]">
                          <div>
                            <div className="text-[10px] font-semibold text-vt-muted">Vehicles (Live)</div>
                            <div className="mt-0.5 flex flex-wrap items-baseline gap-1 font-display font-extrabold tabular-nums text-vt-ink">
                              <span>{t.vehicleCount} direct</span>
                              {hasNetworkExtra && (
                                <span className="rounded bg-vt-greenSoft px-1.5 py-0.2 text-[9.5px] font-bold text-vt-green">
                                  {networkVeh} total
                                </span>
                              )}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] font-semibold text-vt-muted">Alert Wallet</div>
                            <div className="mt-0.5 font-display font-extrabold tabular-nums text-vt-ink">
                              {formatInr(t.alertWalletInr)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] font-semibold text-vt-muted">History Lock</div>
                            <div className="mt-0.5 font-display font-bold tabular-nums text-vt-ink">
                              {t.dataRestrictionDays}d
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] font-semibold text-vt-muted">POI Radius</div>
                            <div className="mt-0.5 font-display font-bold tabular-nums text-vt-ink">
                              {t.nearestPoiRadiusM}m
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Footer Action Bar */}
                      <div className="mt-3.5 flex flex-wrap items-center gap-1.5 border-t border-vt-line pt-3">
                        <button
                          type="button"
                          disabled={!t.phone || busyKey === `call-${t.id}`}
                          onClick={() => void runSafe(`call-${t.id}`, () => onInitiateCall(t.name, 'DEALER', t.phone))}
                          className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-vt-greenSoft px-3 py-1.5 text-[11px] font-bold text-vt-green transition hover:bg-vt-green hover:text-white disabled:opacity-45"
                        >
                          <PhoneCall className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{t.phone ? t.phone : 'No phone'}</span>
                        </button>

                        {!isRoot && (
                          <button
                            type="button"
                            onClick={() => {
                              setCoinTarget(t.id);
                              setSection('COINS');
                            }}
                            title={`Transfer coins to ${t.name}`}
                            className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-vt-orangeSoft px-2.5 py-1.5 text-[11px] font-bold text-[#b45309] transition hover:bg-vt-orange hover:text-white dark:border-orange-800/60 dark:text-amber-300"
                          >
                            <Coins className="h-3 w-3" /> Coins
                          </button>
                        )}

                        {canManageTenants && onUpdateTenant && (
                          <button
                            type="button"
                            onClick={() => openEditTenantModal(t)}
                            title={`Edit ${t.name}`}
                            aria-label={`Edit ${t.name}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-vt-line bg-vt-surface2 text-vt-muted transition hover:border-vt-green hover:text-vt-green"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        )}

                        {!isRoot && canManageTenants && onUpdateTenant && (
                          <button
                            type="button"
                            disabled={busyKey === `toggle-${t.id}`}
                            onClick={() =>
                              void runSafe(`toggle-${t.id}`, async () => {
                                await onUpdateTenant(t.id, { status: isSuspended ? 'ACTIVE' : 'SUSPENDED' });
                              })
                            }
                            title={isSuspended ? `Activate ${t.name}` : `Suspend ${t.name}`}
                            aria-label={isSuspended ? `Activate ${t.name}` : `Suspend ${t.name}`}
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-full border border-vt-line bg-vt-surface2 transition disabled:opacity-50 ${
                              isSuspended
                                ? 'text-vt-green hover:border-vt-green hover:bg-vt-greenSoft'
                                : 'text-amber-600 hover:border-amber-400 hover:bg-amber-50 dark:text-amber-400'
                            }`}
                          >
                            {isSuspended ? <PlayCircle className="h-3.5 w-3.5" /> : <PauseCircle className="h-3.5 w-3.5" />}
                          </button>
                        )}

                        {!isRoot && canManageTenants && onDeleteTenant && (
                          renderDeleteButton(t.id, t.name, () => onDeleteTenant(t.id))
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Create / Edit Partner & Client Organization Modal */}
            {tenantModalOpen && (
              <div
                className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-5"
                onClick={() => setTenantModalOpen(false)}
              >
                <div
                  className="vt-card flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between border-b border-vt-line bg-vt-surface2 px-5 py-3.5">
                    <div>
                      <h3 className="font-display text-base font-bold text-vt-ink">
                        {editingTenantId ? `Edit Organization — ${tFormName}` : 'Add Reseller, Dealer or Client'}
                      </h3>
                      <p className="text-[11px] text-vt-muted">
                        {editingTenantId
                          ? 'Update organization profile, parent hierarchy, limits, and active status.'
                          : 'Creates the organization plus its login account with role-mapped permissions.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTenantModalOpen(false)}
                      aria-label="Close organization modal"
                      className="rounded-full p-1.5 text-vt-muted hover:bg-vt-card hover:text-vt-ink"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex-1 space-y-3.5 overflow-y-auto p-5">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">
                          Organization Name *
                        </span>
                        <input
                          type="text"
                          value={tFormName}
                          onChange={(e) => setTFormName(e.target.value)}
                          placeholder="e.g. Rajasthan Fleet Partners"
                          className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-sm font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">Tier Type *</span>
                        <div className="relative">
                          <select
                            disabled={isEditingRoot}
                            value={isEditingRoot ? 'SUPER_ADMIN' : tFormType}
                            onChange={(e) => setTFormType(e.target.value as typeof tFormType)}
                            className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3.5 pr-8 text-sm font-semibold text-vt-ink focus:border-vt-green focus:outline-none disabled:opacity-60"
                          >
                            {isEditingRoot && <option value="SUPER_ADMIN">SUPER ADMIN</option>}
                            <option value="MASTER_RESELLER">MASTER RESELLER</option>
                            <option value="RESELLER">RESELLER</option>
                            <option value="DEALER">DEALER</option>
                            <option value="SUB_DEALER">SUB DEALER</option>
                            <option value="CLIENT">CLIENT</option>
                            <option value="PERSONAL">PERSONAL</option>
                          </select>
                          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-vt-muted" />
                        </div>
                      </label>
                    </div>

                    {!isEditingRoot && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="block space-y-1">
                          <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">
                            Parent Organization
                          </span>
                          <div className="relative">
                            <select
                              value={tFormParentId}
                              onChange={(e) => setTFormParentId(e.target.value)}
                              className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3.5 pr-8 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                            >
                              {tenants
                                .filter((opt) => opt.id !== editingTenantId)
                                .map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.name} ({opt.type.replace(/_/g, ' ')})
                                  </option>
                                ))}
                            </select>
                            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                          </div>
                        </label>

                        <label className="block space-y-1">
                          <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">Account Status</span>
                          <div className="relative">
                            <select
                              value={tFormStatus}
                              onChange={(e) => setTFormStatus(e.target.value as 'ACTIVE' | 'SUSPENDED')}
                              className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3.5 pr-8 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                            >
                              <option value="ACTIVE">ACTIVE</option>
                              <option value="SUSPENDED">SUSPENDED</option>
                            </select>
                            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                          </div>
                        </label>
                      </div>
                    )}

                    {/* Login Credentials (Create mode only) */}
                    {!editingTenantId && (
                      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-vt-line bg-vt-surface2/70 p-3.5 sm:grid-cols-3">
                        <label className="block space-y-1">
                          <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                            Login Username *
                          </span>
                          <input
                            type="text"
                            value={tFormUsername}
                            onChange={(e) => setTFormUsername(e.target.value)}
                            placeholder="e.g. rajfleet"
                            className="w-full rounded-xl border border-vt-line bg-vt-card px-3 py-1.5 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                            Password (8+ chars) *
                          </span>
                          <input
                            type="password"
                            value={tFormPassword}
                            onChange={(e) => setTFormPassword(e.target.value)}
                            placeholder="Min 8 characters"
                            className="w-full rounded-xl border border-vt-line bg-vt-card px-3 py-1.5 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                            Contact Person
                          </span>
                          <input
                            type="text"
                            value={tFormContactName}
                            onChange={(e) => setTFormContactName(e.target.value)}
                            placeholder="e.g. Suresh Sharma"
                            className="w-full rounded-xl border border-vt-line bg-vt-card px-3 py-1.5 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                          />
                        </label>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">
                          Mobile Number (10 digits)
                        </span>
                        <div className="flex items-center overflow-hidden rounded-xl border border-vt-line bg-vt-surface2 focus-within:border-vt-green">
                          <span className="border-r border-vt-line px-2.5 py-2 text-xs font-bold text-vt-muted">+91</span>
                          <input
                            type="tel"
                            inputMode="numeric"
                            maxLength={10}
                            value={tFormPhone}
                            onChange={(e) => setTFormPhone(sanitizePhoneInput(e.target.value))}
                            placeholder="9876543210"
                            className="w-full bg-transparent px-3 py-2 text-xs font-semibold text-vt-ink focus:outline-none"
                          />
                        </div>
                      </label>

                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">Email</span>
                        <input
                          type="email"
                          value={tFormEmail}
                          onChange={(e) => setTFormEmail(e.target.value)}
                          placeholder="ops@partnerdomain.com"
                          className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">City</span>
                        <input
                          type="text"
                          value={tFormCity}
                          onChange={(e) => setTFormCity(e.target.value)}
                          placeholder="e.g. Jaipur"
                          className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">State</span>
                        <input
                          type="text"
                          value={tFormState}
                          onChange={(e) => setTFormState(e.target.value)}
                          placeholder="e.g. Rajasthan"
                          className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">
                          Custom Domain
                        </span>
                        <input
                          type="text"
                          value={tFormDomain}
                          onChange={(e) => setTFormDomain(e.target.value)}
                          placeholder="track.partner.com"
                          className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">
                          GSTIN (Optional · 15 chars)
                        </span>
                        <input
                          type="text"
                          maxLength={15}
                          value={tFormGstin}
                          onChange={(e) => setTFormGstin(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, ''))}
                          placeholder="08AABCV1234F1Z5"
                          className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 font-mono text-xs font-semibold uppercase text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">
                          History Lock (Days)
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={3650}
                          value={tFormHistoryDays}
                          onChange={(e) => setTFormHistoryDays(Number(e.target.value))}
                          className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">
                          Nearest POI Radius (m)
                        </span>
                        <input
                          type="number"
                          min={10}
                          max={100000}
                          value={tFormPoiRadius}
                          onChange={(e) => setTFormPoiRadius(Number(e.target.value))}
                          className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>

                      {!editingTenantId && (
                        <>
                          <label className="block space-y-1">
                            <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">
                              Subscription Start *
                            </span>
                            <input
                              type="date"
                              value={tFormSubStart}
                              onChange={(e) => setTFormSubStart(e.target.value)}
                              className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                            />
                          </label>
                          <label className="block space-y-1">
                            <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">
                              Subscription Due *
                            </span>
                            <input
                              type="date"
                              value={tFormSubDue}
                              onChange={(e) => setTFormSubDue(e.target.value)}
                              className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                            />
                          </label>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 border-t border-vt-line bg-vt-surface2 px-5 py-3.5">
                    <button
                      type="button"
                      onClick={() => setTenantModalOpen(false)}
                      className="rounded-full border border-vt-line bg-vt-card px-4 py-2 text-xs font-bold text-vt-ink hover:bg-vt-surface2"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === 'save-tenant'}
                      onClick={() => {
                        if (tFormName.trim().length < 2) {
                          setActionErr('Organization name must be at least 2 characters.');
                          return;
                        }
                        if (tFormPhone && !isValidIndianPhone(tFormPhone)) {
                          setActionErr('Mobile number must be a valid 10-digit Indian mobile (starts with 6–9).');
                          return;
                        }
                        if (tFormEmail.trim() && !isValidEmail(tFormEmail.trim())) {
                          setActionErr('Enter a valid email address.');
                          return;
                        }
                        if (tFormGstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(tFormGstin)) {
                          setActionErr('GSTIN must be a valid 15-character Indian GST number.');
                          return;
                        }
                        if (!editingTenantId) {
                          if (tFormUsername.trim().length < 3) {
                            setActionErr('Login username must be at least 3 characters.');
                            return;
                          }
                          if (tFormPassword.length < 8) {
                            setActionErr('Login password must be at least 8 characters.');
                            return;
                          }
                          if (!tFormSubStart || !tFormSubDue || tFormSubDue < tFormSubStart) {
                            setActionErr('Subscription due date must be on or after start date.');
                            return;
                          }
                        }

                        void runSafe('save-tenant', async () => {
                          if (editingTenantId && onUpdateTenant) {
                            await onUpdateTenant(editingTenantId, {
                              name: tFormName.trim(),
                              ...(isEditingRoot ? {} : { type: tFormType, parentId: tFormParentId || null, status: tFormStatus }),
                              phone: tFormPhone || '',
                              email: tFormEmail.trim() || '',
                              city: tFormCity.trim() || undefined,
                              state: tFormState.trim() || undefined,
                              customDomain: tFormDomain.trim(),
                              gstin: tFormGstin,
                              dataRestrictionDays: Number(tFormHistoryDays) || 180,
                              nearestPoiRadiusM: Number(tFormPoiRadius) || 3000,
                            });
                          } else if (onCreateTenant) {
                            await onCreateTenant({
                              companyName: tFormName.trim(),
                              type: tFormType,
                              parentId: tFormParentId || undefined,
                              username: tFormUsername.trim(),
                              password: tFormPassword,
                              contactName: tFormContactName.trim() || tFormName.trim(),
                              phone: tFormPhone || '',
                              email: tFormEmail.trim() || '',
                              city: tFormCity.trim(),
                              state: tFormState.trim(),
                              customDomain: tFormDomain.trim() || undefined,
                              gstin: tFormGstin || undefined,
                              dataRestrictionDays: Number(tFormHistoryDays) || 180,
                              nearestPoiRadiusM: Number(tFormPoiRadius) || 3000,
                              subscriptionStartDate: tFormSubStart,
                              subscriptionDueDate: tFormSubDue,
                              active: tFormStatus === 'ACTIVE',
                            });
                          }
                          setTenantModalOpen(false);
                        });
                      }}
                      className="rounded-full bg-vt-green px-5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-vt-green2 disabled:opacity-50"
                    >
                      {busyKey === 'save-tenant'
                        ? 'Saving...'
                        : editingTenantId
                          ? 'Save Organization'
                          : 'Create Organization'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* 2. Coins & GST Billing (Executive KPIs, Safe Coin Transfer, Alert Wallet Top-Up, Indian GST Invoicing & Printable Tax Invoice) */}
      {section === 'COINS' && (() => {
        const rootTenant = tenants[0] || null;
        const hqCoins = rootTenant?.coinBalance ?? 0;
        const hqAlertWallet = rootTenant?.alertWalletInr ?? 0;
        const paidInvoices = invoices.filter((i) => i.status === 'PAID');
        const unpaidInvoices = invoices.filter((i) => i.status !== 'PAID');
        const collectedInr = Number(paidInvoices.reduce((s, i) => s + (Number(i.totalInr) || 0), 0).toFixed(2));
        const pendingInr = Number(unpaidInvoices.reduce((s, i) => s + (Number(i.totalInr) || 0), 0).toFixed(2));
        const todayStr = todayIsoDate();
        const overdueCount = unpaidInvoices.filter((i) => i.dueDate && i.dueDate < todayStr).length;

        const cleanSubtotal = Number((Number(invAmount) || 0).toFixed(2));
        const cleanGstAmt = Number(((cleanSubtotal * (Number(invGstPct) || 0)) / 100).toFixed(2));
        const cleanGrandTotal = Number((cleanSubtotal + cleanGstAmt).toFixed(2));
        const halfGst = Number((cleanGstAmt / 2).toFixed(2));

        const selectedTargetOrg = targetTenants.find((t) => t.id === effectiveCoinTarget) || null;
        const postTransferBalance = Math.max(0, hqCoins - (Number.isFinite(coinAmount) && coinAmount > 0 ? coinAmount : 0));

        const filteredInvoices = invoices.filter((i) => {
          if (invStatusFilter !== 'ALL' && i.status !== invStatusFilter) return false;
          const q = invSearch.trim().toLowerCase();
          if (!q) return true;
          return (
            i.invoiceNumber.toLowerCase().includes(q) ||
            i.tenantName.toLowerCase().includes(q) ||
            (i.targetRef || '').toLowerCase().includes(q) ||
            (i.paymentMode || '').toLowerCase().includes(q)
          );
        });

        const filteredLedger = coinTransactions.filter((c) => {
          if (ledgerFilter !== 'ALL' && c.walletKind !== ledgerFilter) return false;
          const q = ledgerSearch.trim().toLowerCase();
          if (!q) return true;
          return (
            c.counterpartyName.toLowerCase().includes(q) ||
            c.note.toLowerCase().includes(q) ||
            c.txType.toLowerCase().includes(q)
          );
        });
        const shownLedger = showAllLedger ? filteredLedger : filteredLedger.slice(0, 8);

        const csvSafe = (val: unknown) => {
          const s = String(val ?? '');
          const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
          return `"${safe.replace(/"/g, '""')}"`;
        };

        const exportInvoicesCsv = () => {
          const header = ['Invoice #', 'Client', 'Description', 'Subtotal (INR)', 'GST %', 'GST (INR)', 'Total (INR)', 'Mode', 'Status', 'Due Date', 'Created At'];
          const rows = filteredInvoices.map((i) => [
            i.invoiceNumber, i.tenantName, i.targetRef, i.subtotalInr, i.gstPct, i.gstInr, i.totalInr, i.paymentMode, i.status, i.dueDate, i.createdAt,
          ]);
          const csv = [header, ...rows].map((r) => r.map(csvSafe).join(',')).join('\n');
          void exportTextFile(`vandetrack-gst-invoices-${todayStr}.csv`, csv, 'text/csv');
        };

        const exportLedgerCsv = () => {
          const header = ['Timestamp', 'Wallet', 'Type', 'Counterparty', 'Amount', 'Note'];
          const rows = filteredLedger.map((c) => [
            c.createdAt, c.walletKind, c.txType, c.counterpartyName, c.amount, c.note,
          ]);
          const csv = [header, ...rows].map((r) => r.map(csvSafe).join(',')).join('\n');
          void exportTextFile(`vandetrack-wallet-ledger-${todayStr}.csv`, csv, 'text/csv');
        };

        const formatIstShort = (iso: string) => {
          try {
            return new Intl.DateTimeFormat('en-IN', {
              timeZone: 'Asia/Kolkata',
              day: '2-digit',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
              hour12: true,
            }).format(new Date(iso));
          } catch {
            return iso.slice(0, 10);
          }
        };

        const modeLabel = (m: string) =>
          m === 'RAZORPAY_UPI'
            ? 'UPI'
            : m === 'CASH_TECH'
              ? 'Cash'
              : m === 'NEFT'
                ? 'NEFT'
                : m === 'CARD'
                  ? 'Card'
                  : 'Pending';

        return (
          <div className="space-y-4">
            {/* 4-Card Financial KPI Strip */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Available Coins</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-vt-green">
                    {hqCoins.toLocaleString('en-IN')}
                  </div>
                  <div className="text-[10.5px] font-medium text-vt-muted">
                    {rootTenant?.name || 'HQ'} · ready to allocate
                  </div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-vt-greenSoft text-vt-green">
                  <Coins className="h-5 w-5" />
                </span>
              </div>

              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Alert Wallet</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-vt-orange">
                    {formatInr(hqAlertWallet)}
                  </div>
                  <div className="text-[10.5px] font-medium text-vt-muted">SMS &amp; WhatsApp alert credits</div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-vt-orangeSoft text-vt-orange">
                  <Wallet className="h-5 w-5" />
                </span>
              </div>

              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Collected GST Revenue</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-[#1976d2] dark:text-blue-400">
                    {formatInr(collectedInr)}
                  </div>
                  <div className="text-[10.5px] font-medium text-vt-muted">
                    {paidInvoices.length} paid invoice{paidInvoices.length === 1 ? '' : 's'}
                  </div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-[#1976d2] dark:bg-blue-950/40 dark:text-blue-400">
                  <CheckCircle2 className="h-5 w-5" />
                </span>
              </div>

              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Pending Receivables</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-amber-600 dark:text-amber-400">
                    {formatInr(pendingInr)}
                  </div>
                  <div className="text-[10.5px] font-medium text-vt-muted">
                    {unpaidInvoices.length} open
                    {overdueCount > 0 && (
                      <span className="font-bold text-red-600 dark:text-red-400"> · {overdueCount} overdue</span>
                    )}
                  </div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/40 dark:text-amber-400">
                  <FileText className="h-5 w-5" />
                </span>
              </div>
            </div>

            {/* Main 2-Column Billing Workspace */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,460px)_minmax(0,1fr)]">
              {/* Left Column: Coin Transfer / Alert Top-Up + Create GST Invoice */}
              <div className="space-y-4">
                <div className="vt-card p-4 sm:p-5">
                  <div className="mb-3.5 flex items-center justify-between gap-2">
                    <div className="inline-flex rounded-full border border-vt-line bg-vt-surface2 p-0.5">
                      <button
                        type="button"
                        onClick={() => setWalletActionTab('COINS')}
                        className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                          walletActionTab === 'COINS' ? 'bg-vt-green text-white shadow-xs' : 'text-vt-muted hover:text-vt-ink'
                        }`}
                      >
                        Coin Transfer
                      </button>
                      <button
                        type="button"
                        onClick={() => setWalletActionTab('ALERT_WALLET')}
                        className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                          walletActionTab === 'ALERT_WALLET'
                            ? 'bg-vt-green text-white shadow-xs'
                            : 'text-vt-muted hover:text-vt-ink'
                        }`}
                      >
                        Alert Wallet Top-Up
                      </button>
                    </div>
                    <span className="rounded-full bg-vt-surface2 px-2.5 py-0.5 text-[10.5px] font-bold tabular-nums text-vt-muted ring-1 ring-vt-line">
                      {walletActionTab === 'COINS'
                        ? `Bal: ${hqCoins.toLocaleString('en-IN')}`
                        : `Bal: ${formatInr(hqAlertWallet)}`}
                    </span>
                  </div>

                  {walletActionTab === 'COINS' ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!effectiveCoinTarget) {
                          setActionErr('No downstream account available for coin transfer.');
                          return;
                        }
                        if (selectedTargetOrg?.status === 'SUSPENDED') {
                          setActionErr(`Cannot transfer coins to suspended account "${selectedTargetOrg.name}". Activate it first.`);
                          return;
                        }
                        if (coinAmount < 1 || !Number.isInteger(coinAmount)) {
                          setActionErr('Coin amount must be a positive whole number.');
                          return;
                        }
                        if (rootTenant && coinAmount > rootTenant.coinBalance) {
                          setActionErr('Insufficient coin balance in source account.');
                          return;
                        }
                        void runSafe('coin-transfer', async () => {
                          await onTransferCoins(
                            effectiveCoinTarget,
                            coinAmount,
                            coinNote.trim() || 'Dealer Credit Allocation'
                          );
                          setCoinNote('Dealer Credit Allocation');
                        });
                      }}
                      className="space-y-3"
                    >
                      {targetTenants.length === 0 ? (
                        <p className="text-xs text-vt-muted">No downstream dealer or client accounts exist yet.</p>
                      ) : (
                        <>
                          <label className="block space-y-1">
                            <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                              Recipient Organization *
                            </span>
                            <div className="relative">
                              <select
                                aria-label="Target Account"
                                value={effectiveCoinTarget}
                                onChange={(e) => setCoinTarget(e.target.value)}
                                className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2.5 pl-3.5 pr-9 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                              >
                                {targetTenants.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name} (Bal: {t.coinBalance.toLocaleString('en-IN')}
                                    {t.status === 'SUSPENDED' ? ' · SUSPENDED' : ''})
                                  </option>
                                ))}
                              </select>
                              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-vt-muted" />
                            </div>
                          </label>

                          {/* Quick Amount Presets */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-bold uppercase text-vt-muted">Quick:</span>
                            {[10, 25, 50, 100, 500].map((amt) => (
                              <button
                                key={amt}
                                type="button"
                                onClick={() => setCoinAmount(amt)}
                                className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold transition ${
                                  coinAmount === amt
                                    ? 'border-vt-green bg-vt-greenSoft text-vt-green'
                                    : 'border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink'
                                }`}
                              >
                                +{amt}
                              </button>
                            ))}
                          </div>

                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            <label className="block space-y-1">
                              <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                                Coins to Transfer *
                              </span>
                              <input
                                required
                                type="number"
                                min={1}
                                max={Math.max(1, hqCoins)}
                                step={1}
                                aria-label="Coin Amount"
                                value={coinAmount}
                                onChange={(e) => setCoinAmount(Number(e.target.value))}
                                className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-bold tabular-nums text-vt-ink focus:border-vt-green focus:outline-none"
                              />
                            </label>
                            <label className="block space-y-1">
                              <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                                Reference / Note
                              </span>
                              <input
                                aria-label="Transfer Note"
                                placeholder="Dealer Credit Allocation"
                                value={coinNote}
                                onChange={(e) => setCoinNote(e.target.value)}
                                className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-medium text-vt-ink focus:border-vt-green focus:outline-none"
                              />
                            </label>
                          </div>

                          <div className="flex items-center justify-between rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 text-[11px]">
                            <span className="text-vt-muted">Post-transfer HQ balance:</span>
                            <span className="font-display font-extrabold tabular-nums text-vt-ink">
                              {hqCoins.toLocaleString('en-IN')} →{' '}
                              <span className="text-vt-green">{postTransferBalance.toLocaleString('en-IN')} Coins</span>
                            </span>
                          </div>

                          <button
                            type="submit"
                            disabled={busyKey === 'coin-transfer' || selectedTargetOrg?.status === 'SUSPENDED'}
                            className="w-full rounded-full bg-vt-green py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-vt-green2 disabled:opacity-50"
                          >
                            {busyKey === 'coin-transfer'
                              ? 'Transferring...'
                              : selectedTargetOrg?.status === 'SUSPENDED'
                                ? 'Target Account Suspended'
                                : `Transfer ${coinAmount || 0} Coins`}
                          </button>
                        </>
                      )}
                    </form>
                  ) : (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!onRechargeWallet) return;
                        if (!Number.isFinite(walletTopupAmt) || walletTopupAmt <= 0 || walletTopupAmt > 500_000) {
                          setActionErr('Top-up amount must be between ₹1 and ₹5,00,000.');
                          return;
                        }
                        void runSafe('wallet-topup', async () => {
                          await onRechargeWallet(Number(walletTopupAmt));
                        });
                      }}
                      className="space-y-3"
                    >
                      <p className="text-[11px] leading-relaxed text-vt-muted">
                        Credits the SMS &amp; WhatsApp alert wallet as an <b>Admin Manual Credit</b>. For verified
                        customer UPI/card payments, configure live Razorpay keys under <b>India APIs &amp; Launch</b>.
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[500, 1000, 2500, 5000].map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => setWalletTopupAmt(amt)}
                            className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold transition ${
                              walletTopupAmt === amt
                                ? 'border-vt-orange bg-vt-orangeSoft text-[#b45309] dark:text-amber-300'
                                : 'border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink'
                            }`}
                          >
                            +₹{amt.toLocaleString('en-IN')}
                          </button>
                        ))}
                      </div>
                      <label className="block space-y-1">
                        <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                          Top-Up Amount (INR) *
                        </span>
                        <input
                          required
                          type="number"
                          min={1}
                          max={500000}
                          value={walletTopupAmt}
                          onChange={(e) => setWalletTopupAmt(Number(e.target.value))}
                          className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-bold tabular-nums text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>
                      <button
                        type="submit"
                        disabled={!onRechargeWallet || busyKey === 'wallet-topup'}
                        className="w-full rounded-full bg-vt-orange py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-vt-orange2 disabled:opacity-50"
                      >
                        {busyKey === 'wallet-topup'
                          ? 'Crediting...'
                          : `Credit ${formatInr(walletTopupAmt || 0)} to Alert Wallet`}
                      </button>
                    </form>
                  )}
                </div>

                {/* Create Indian GST Invoice Form */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!invTenant.trim()) {
                      setActionErr('Client / organization name is required.');
                      return;
                    }
                    if (!Number.isFinite(invAmount) || invAmount <= 0) {
                      setActionErr('Invoice subtotal must be greater than ₹0.');
                      return;
                    }
                    if (
                      invBuyerGstin &&
                      !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(invBuyerGstin)
                    ) {
                      setActionErr('Buyer GSTIN must be a valid 15-character Indian GST number.');
                      return;
                    }
                    if ((invStatus === 'PAID' || invStatus === 'PARTIAL') && invMode === 'PENDING') {
                      setActionErr(`Select a payment mode (UPI, NEFT, Card, or Cash) for ${invStatus} invoices.`);
                      return;
                    }
                    void runSafe('create-inv', async () => {
                      await onCreateInvoice({
                        tenantId: invTenantId || undefined,
                        tenantName: invTenant.trim(),
                        targetRef: invRef.trim() || 'Annual GPS Subscription / Coins',
                        subtotalInr: cleanSubtotal,
                        gstPct: Number(invGstPct),
                        gstMode: invGstMode,
                        buyerGstin: invBuyerGstin || undefined,
                        dueDate: invDueDate || undefined,
                        status: invStatus,
                        paymentMode: invStatus === 'PENDING' ? 'PENDING' : invMode,
                      });
                      setInvTenantId('');
                      setInvTenant('');
                      setInvBuyerGstin('');
                    });
                  }}
                  className="vt-card space-y-3 p-4 sm:p-5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-sm font-bold text-vt-ink">Create GST Tax Invoice</h3>
                      <p className="text-[11px] text-vt-muted">SAC 998314 · Auto CGST/SGST or IGST calculation</p>
                    </div>
                    <span className="rounded-full bg-vt-orangeSoft px-2 py-0.5 text-[9.5px] font-extrabold text-[#b45309] dark:text-amber-300">
                      GST Ready
                    </span>
                  </div>

                  {/* Quick Pick Existing Client/Partner */}
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                      Quick Select Organization
                    </span>
                    <div className="relative">
                      <select
                        aria-label="Quick select client organization"
                        value={invTenantId}
                        onChange={(e) => {
                          const id = e.target.value;
                          setInvTenantId(id);
                          const found = tenants.find((x) => x.id === id);
                          if (found) {
                            setInvTenant(found.name);
                            setInvBuyerGstin(found.gstin || '');
                          }
                        }}
                        className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3.5 pr-9 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                      >
                        <option value="">Custom / External Client...</option>
                        {tenants.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.type.replace(/_/g, ' ')})
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                    </div>
                  </label>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="block space-y-1">
                      <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                        Client / Transporter Name *
                      </span>
                      <input
                        required
                        aria-label="Invoice Client Name"
                        placeholder="e.g. Surya Highway Logistics"
                        value={invTenant}
                        onChange={(e) => {
                          setInvTenant(e.target.value);
                          if (invTenantId) setInvTenantId('');
                        }}
                        className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                        Buyer GSTIN (Optional)
                      </span>
                      <input
                        aria-label="Buyer GSTIN"
                        maxLength={15}
                        placeholder="08AADCS4321P1Z1"
                        value={invBuyerGstin}
                        onChange={(e) => setInvBuyerGstin(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, ''))}
                        className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 font-mono text-xs font-semibold uppercase text-vt-ink focus:border-vt-green focus:outline-none"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                      Line Item / Reference *
                    </span>
                    <input
                      required
                      aria-label="Invoice Description"
                      placeholder="Annual GPS Subscription / Coins"
                      value={invRef}
                      onChange={(e) => setInvRef(e.target.value)}
                      className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-medium text-vt-ink focus:border-vt-green focus:outline-none"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    <label className="block space-y-1">
                      <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Subtotal (₹) *</span>
                      <input
                        required
                        type="number"
                        min={1}
                        step="0.01"
                        aria-label="Subtotal INR"
                        value={invAmount}
                        onChange={(e) => setInvAmount(Number(e.target.value))}
                        className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 text-xs font-bold tabular-nums text-vt-ink focus:border-vt-green focus:outline-none"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">GST Slab *</span>
                      <div className="relative">
                        <select
                          aria-label="GST Percent"
                          value={invGstPct}
                          onChange={(e) => setInvGstPct(Number(e.target.value))}
                          className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3 pr-7 text-xs font-bold text-vt-ink focus:border-vt-green focus:outline-none"
                        >
                          <option value={0}>0% (Exempt)</option>
                          <option value={5}>5% GST</option>
                          <option value={12}>12% GST</option>
                          <option value={18}>18% GST</option>
                          <option value={28}>28% GST</option>
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                      </div>
                    </label>

                    <label className="block space-y-1 col-span-2 sm:col-span-1">
                      <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Tax Type</span>
                      <div className="relative">
                        <select
                          aria-label="GST Tax Mode"
                          value={invGstMode}
                          onChange={(e) => setInvGstMode(e.target.value as 'CGST_SGST' | 'IGST')}
                          className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3 pr-7 text-xs font-bold text-vt-ink focus:border-vt-green focus:outline-none"
                        >
                          <option value="CGST_SGST">CGST + SGST</option>
                          <option value="IGST">IGST (Inter-State)</option>
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                      </div>
                    </label>

                    <label className="block space-y-1">
                      <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Due Date *</span>
                      <input
                        type="date"
                        aria-label="Due Date"
                        value={invDueDate}
                        onChange={(e) => setInvDueDate(e.target.value)}
                        className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-2.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Status *</span>
                      <div className="relative">
                        <select
                          aria-label="Invoice Status"
                          value={invStatus}
                          onChange={(e) => {
                            const next = e.target.value as 'PENDING' | 'PARTIAL' | 'PAID';
                            setInvStatus(next);
                            if (next === 'PENDING') {
                              setInvMode('PENDING');
                            } else if (invMode === 'PENDING') {
                              setInvMode('RAZORPAY_UPI');
                            }
                          }}
                          className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3 pr-7 text-xs font-bold text-vt-ink focus:border-vt-green focus:outline-none"
                        >
                          <option value="PENDING">PENDING</option>
                          <option value="PARTIAL">PARTIAL</option>
                          <option value="PAID">PAID</option>
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                      </div>
                    </label>

                    <label className="block space-y-1">
                      <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                        Payment Mode *
                      </span>
                      <div className="relative">
                        <select
                          aria-label="Payment Mode"
                          disabled={invStatus === 'PENDING'}
                          value={invStatus === 'PENDING' ? 'PENDING' : invMode}
                          onChange={(e) => setInvMode(e.target.value as typeof invMode)}
                          className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3 pr-7 text-xs font-bold text-vt-ink focus:border-vt-green focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {invStatus === 'PENDING' && <option value="PENDING">Awaiting Payment</option>}
                          <option value="RAZORPAY_UPI">Razorpay / UPI</option>
                          <option value="NEFT">NEFT / RTGS</option>
                          <option value="CARD">Card</option>
                          <option value="CASH_TECH">Cash</option>
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                      </div>
                    </label>
                  </div>

                  {/* Live Exact Indian GST Breakdown Box */}
                  <div className="space-y-1 rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2.5 text-[11px]">
                    <div className="flex justify-between text-vt-muted">
                      <span>Taxable Subtotal</span>
                      <span className="font-semibold tabular-nums text-vt-ink">{formatInr(cleanSubtotal)}</span>
                    </div>
                    {invGstMode === 'CGST_SGST' ? (
                      <>
                        <div className="flex justify-between text-vt-muted">
                          <span>CGST ({invGstPct / 2}%)</span>
                          <span className="font-semibold tabular-nums text-vt-ink">{formatInr(halfGst)}</span>
                        </div>
                        <div className="flex justify-between text-vt-muted">
                          <span>SGST ({invGstPct / 2}%)</span>
                          <span className="font-semibold tabular-nums text-vt-ink">
                            {formatInr(Number((cleanGstAmt - halfGst).toFixed(2)))}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="flex justify-between text-vt-muted">
                        <span>IGST ({invGstPct}%)</span>
                        <span className="font-semibold tabular-nums text-vt-ink">{formatInr(cleanGstAmt)}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-vt-line pt-1.5 font-display text-xs font-extrabold text-vt-ink">
                      <span>Grand Total (INR)</span>
                      <span className="tabular-nums text-vt-green">{formatInr(cleanGrandTotal)}</span>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busyKey === 'create-inv'}
                    className="w-full rounded-full bg-vt-orange py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-vt-orange2 disabled:opacity-50"
                  >
                    {busyKey === 'create-inv' ? 'Generating...' : `Generate GST Invoice (${formatInr(cleanGrandTotal)})`}
                  </button>
                </form>
              </div>

              {/* Right Column: Recent Invoices Table + Filtered Wallet Ledger */}
              <div className="space-y-4">
                <div className="vt-card overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-vt-line bg-vt-surface2 px-4 py-3">
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-sm font-bold text-vt-ink">
                        GST Invoices ({filteredInvoices.length}/{invoices.length})
                      </h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(['ALL', 'PAID', 'PENDING', 'PARTIAL'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setInvStatusFilter(st)}
                          className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-bold transition ${
                            invStatusFilter === st
                              ? 'bg-vt-green text-white'
                              : 'border border-vt-line bg-vt-card text-vt-muted hover:text-vt-ink'
                          }`}
                        >
                          {st === 'ALL' ? 'All' : st}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={exportInvoicesCsv}
                        disabled={filteredInvoices.length === 0}
                        className="inline-flex items-center gap-1 rounded-full border border-vt-line bg-vt-card px-2.5 py-0.5 text-[10.5px] font-bold text-vt-ink hover:border-vt-green disabled:opacity-45"
                      >
                        <Download className="h-3 w-3" /> CSV
                      </button>
                    </div>
                  </div>

                  <div className="border-b border-vt-line px-4 py-2">
                    <div className="flex items-center gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-3 py-1.5 focus-within:border-vt-green">
                      <Search className="h-3.5 w-3.5 text-vt-muted" />
                      <input
                        type="text"
                        aria-label="Search invoices"
                        value={invSearch}
                        onChange={(e) => setInvSearch(e.target.value)}
                        placeholder="Search invoice #, client, reference, or payment mode..."
                        className="w-full bg-transparent text-xs text-vt-ink placeholder:text-vt-muted focus:outline-none"
                      />
                      {invSearch && (
                        <button type="button" onClick={() => setInvSearch('')} aria-label="Clear invoice search">
                          <X className="h-3.5 w-3.5 text-vt-muted" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[540px] text-left text-xs">
                      <thead className="border-b border-vt-line bg-vt-surface2/60 text-[10px] font-bold uppercase tracking-wider text-vt-muted">
                        <tr>
                          <th className="px-4 py-2.5">Invoice #</th>
                          <th className="py-2.5">Client &amp; Item</th>
                          <th className="py-2.5">Total</th>
                          <th className="py-2.5">Status</th>
                          <th className="px-4 py-2.5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-vt-line">
                        {filteredInvoices.map((i) => {
                          const isOverdue = i.status !== 'PAID' && Boolean(i.dueDate) && i.dueDate < todayStr;
                          return (
                            <tr key={i.id} className="hover:bg-vt-surface2/50">
                              <td className="px-4 py-2.5 align-top">
                                <div className="font-mono text-xs font-bold text-vt-ink">{i.invoiceNumber}</div>
                                <div
                                  className={`mt-0.5 text-[10px] font-semibold ${
                                    isOverdue ? 'text-red-600 dark:text-red-400' : 'text-vt-muted'
                                  }`}
                                >
                                  Due: {i.dueDate || '—'} {isOverdue ? '· OVERDUE' : ''}
                                </div>
                              </td>
                              <td className="py-2.5 pr-2 align-top">
                                <div className="font-bold text-vt-ink">{i.tenantName}</div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-vt-muted">
                                  <span className="truncate max-w-[180px]">{i.targetRef}</span>
                                  <span className="rounded bg-vt-surface2 px-1.5 py-0.2 text-[9.5px] font-bold text-vt-ink ring-1 ring-vt-line">
                                    {modeLabel(i.paymentMode)}
                                  </span>
                                </div>
                              </td>
                              <td className="py-2.5 align-top">
                                <div className="font-display font-extrabold tabular-nums text-[#1976d2] dark:text-blue-400">
                                  {formatInr(i.totalInr)}
                                </div>
                                <div className="text-[10px] text-vt-muted">incl. {i.gstPct}% GST</div>
                              </td>
                              <td className="py-2.5 align-top">
                                <span
                                  className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                                    i.status === 'PAID'
                                      ? 'bg-vt-greenSoft text-vt-green'
                                      : i.status === 'PARTIAL'
                                        ? 'bg-blue-50 text-[#1976d2] dark:bg-blue-950/40 dark:text-blue-300'
                                        : 'bg-vt-orangeSoft text-[#b45309] dark:text-amber-300'
                                  }`}
                                >
                                  {i.status}
                                </span>
                              </td>
                              <td className="px-4 py-2.5 text-right align-top">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setPreviewInvoice(i)}
                                    title={`View / Print ${i.invoiceNumber}`}
                                    aria-label={`View / Print ${i.invoiceNumber}`}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-vt-line bg-vt-card text-vt-muted transition hover:border-vt-green hover:text-vt-green"
                                  >
                                    <Printer className="h-3.5 w-3.5" />
                                  </button>
                                  {onUpdateInvoice && (
                                    <button
                                      type="button"
                                      disabled={busyKey === `inv-${i.id}`}
                                      onClick={() =>
                                        void runSafe(`inv-${i.id}`, () =>
                                          onUpdateInvoice(
                                            i.id,
                                            i.status === 'PAID' ? 'PENDING' : 'PAID',
                                            i.status === 'PAID' ? 'PENDING' : 'RAZORPAY_UPI'
                                          )
                                        )
                                      }
                                      className="rounded-full border border-vt-line bg-vt-card px-2.5 py-1 text-[10px] font-bold text-vt-ink transition hover:border-vt-green hover:text-vt-green disabled:opacity-50"
                                    >
                                      {i.status === 'PAID' ? 'Mark Unpaid' : 'Mark Paid'}
                                    </button>
                                  )}
                                  {i.status !== 'PAID' && onDeleteInvoice && (
                                    renderDeleteButton(i.id, i.invoiceNumber, () => onDeleteInvoice(i.id))
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {filteredInvoices.length === 0 && (
                          <tr>
                            <td colSpan={5} className="py-8 text-center text-xs text-vt-muted">
                              No invoices match your current filter.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Wallet Ledger Card with Filters, Search, Timestamps & CSV Export */}
                <div className="vt-card overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-vt-line bg-vt-surface2 px-4 py-3">
                    <h3 className="font-display text-sm font-bold text-vt-ink">
                      Wallet Ledger ({filteredLedger.length})
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {([
                        { k: 'ALL', label: 'All' },
                        { k: 'COIN', label: 'Coins' },
                        { k: 'ALERT_INR', label: 'Alert ₹' },
                      ] as const).map((tab) => (
                        <button
                          key={tab.k}
                          type="button"
                          onClick={() => setLedgerFilter(tab.k)}
                          className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-bold transition ${
                            ledgerFilter === tab.k
                              ? 'bg-vt-green text-white'
                              : 'border border-vt-line bg-vt-card text-vt-muted hover:text-vt-ink'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={exportLedgerCsv}
                        disabled={filteredLedger.length === 0}
                        className="inline-flex items-center gap-1 rounded-full border border-vt-line bg-vt-card px-2.5 py-0.5 text-[10.5px] font-bold text-vt-ink hover:border-vt-green disabled:opacity-45"
                      >
                        <Download className="h-3 w-3" /> CSV
                      </button>
                    </div>
                  </div>

                  <div className="border-b border-vt-line px-4 py-2">
                    <div className="flex items-center gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-3 py-1.5 focus-within:border-vt-green">
                      <Search className="h-3.5 w-3.5 text-vt-muted" />
                      <input
                        type="text"
                        aria-label="Search wallet ledger"
                        value={ledgerSearch}
                        onChange={(e) => setLedgerSearch(e.target.value)}
                        placeholder="Search counterparty, transaction type, or note..."
                        className="w-full bg-transparent text-xs text-vt-ink placeholder:text-vt-muted focus:outline-none"
                      />
                      {ledgerSearch && (
                        <button type="button" onClick={() => setLedgerSearch('')} aria-label="Clear ledger search">
                          <X className="h-3.5 w-3.5 text-vt-muted" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="divide-y divide-vt-line px-4">
                    {shownLedger.length === 0 ? (
                      <p className="py-6 text-center text-xs text-vt-muted">No matching wallet transactions.</p>
                    ) : (
                      shownLedger.map((c) => {
                        const isOut = c.txType === 'TRANSFER_OUT' || c.txType === 'DEBIT';
                        return (
                          <div key={c.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate font-bold text-vt-ink">{c.counterpartyName}</span>
                                <span
                                  className={`rounded-full px-1.5 py-0.2 text-[9px] font-extrabold ${
                                    c.walletKind === 'COIN'
                                      ? 'bg-vt-orangeSoft text-[#b45309] dark:text-amber-300'
                                      : 'bg-blue-50 text-[#1976d2] dark:bg-blue-950/40 dark:text-blue-300'
                                  }`}
                                >
                                  {c.walletKind === 'COIN' ? 'COINS' : 'ALERT ₹'}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-vt-muted">
                                {c.txType.replace(/_/g, ' ')} · {c.note}
                              </div>
                            </div>
                            <div className="shrink-0 text-right">
                              <div
                                className={`font-display font-extrabold tabular-nums ${
                                  isOut ? 'text-red-600 dark:text-red-400' : 'text-vt-green'
                                }`}
                              >
                                {isOut ? '−' : '+'}
                                {c.walletKind === 'COIN'
                                  ? `${c.amount.toLocaleString('en-IN')} Coins`
                                  : formatInr(c.amount)}
                              </div>
                              <div className="text-[10px] font-medium text-vt-muted">{formatIstShort(c.createdAt)}</div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {filteredLedger.length > 8 && (
                    <div className="border-t border-vt-line bg-vt-surface2/60 px-4 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => setShowAllLedger((s) => !s)}
                        className="text-[11px] font-bold text-vt-green hover:underline"
                      >
                        {showAllLedger ? 'Show Recent 8' : `Show All ${filteredLedger.length} Transactions`}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Printable Indian GST Tax Invoice Modal */}
            {previewInvoice && (() => {
              const pi = previewInvoice;
              const invHalfGst = Number((pi.gstInr / 2).toFixed(2));
              const isIgst = pi.gstMode === 'IGST';
              return (
                <div
                  className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-5"
                  onClick={() => setPreviewInvoice(null)}
                >
                  <div
                    className="vt-card w-full max-w-xl overflow-hidden"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between border-b border-vt-line bg-vt-green px-5 py-3.5 text-white">
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-widest opacity-85">
                          TAX INVOICE · SAC 998314
                        </div>
                        <h3 className="font-display text-base font-bold">{pi.invoiceNumber}</h3>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-[10px] font-extrabold">
                          {pi.status}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPreviewInvoice(null)}
                          aria-label="Close invoice preview"
                          className="rounded-full p-1 hover:bg-white/15"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-4 p-5 text-xs">
                      <div className="grid grid-cols-2 gap-4 border-b border-vt-line pb-3">
                        <div>
                          <div className="text-[10px] font-bold uppercase text-vt-muted">Billed By (Supplier)</div>
                          <div className="mt-0.5 font-display text-sm font-bold text-vt-ink">
                            {rootTenant?.name || 'VandeTrack HQ'}
                          </div>
                          <div className="text-[11px] text-vt-muted">
                            {[rootTenant?.city, rootTenant?.state].filter(Boolean).join(', ')}
                          </div>
                          {rootTenant?.gstin && (
                            <div className="mt-0.5 font-mono text-[10.5px] font-bold text-vt-ink">
                              GSTIN: {rootTenant.gstin}
                            </div>
                          )}
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] font-bold uppercase text-vt-muted">Billed To (Recipient)</div>
                          <div className="mt-0.5 font-display text-sm font-bold text-vt-ink">{pi.tenantName}</div>
                          {pi.buyerGstin && (
                            <div className="mt-0.5 font-mono text-[10.5px] font-bold text-vt-ink">
                              GSTIN: {pi.buyerGstin}
                            </div>
                          )}
                          <div className="mt-1 text-[10.5px] text-vt-muted">
                            Issued: {formatIstShort(pi.createdAt)} · Due: {pi.dueDate}
                          </div>
                        </div>
                      </div>

                      <div className="overflow-hidden rounded-xl border border-vt-line">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-vt-surface2 text-[10px] uppercase text-vt-muted">
                            <tr>
                              <th className="px-3 py-2">Description (SAC 998314)</th>
                              <th className="px-3 py-2 text-right">Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-vt-line">
                            <tr>
                              <td className="px-3 py-2.5 font-semibold text-vt-ink">{pi.targetRef}</td>
                              <td className="px-3 py-2.5 text-right font-display font-bold tabular-nums">
                                {formatInr(pi.subtotalInr)}
                              </td>
                            </tr>
                            {isIgst ? (
                              <tr>
                                <td className="px-3 py-2 text-vt-muted">IGST ({pi.gstPct}%)</td>
                                <td className="px-3 py-2 text-right font-semibold tabular-nums">
                                  {formatInr(pi.gstInr)}
                                </td>
                              </tr>
                            ) : (
                              <>
                                <tr>
                                  <td className="px-3 py-2 text-vt-muted">CGST ({pi.gstPct / 2}%)</td>
                                  <td className="px-3 py-2 text-right font-semibold tabular-nums">
                                    {formatInr(invHalfGst)}
                                  </td>
                                </tr>
                                <tr>
                                  <td className="px-3 py-2 text-vt-muted">SGST ({pi.gstPct / 2}%)</td>
                                  <td className="px-3 py-2 text-right font-semibold tabular-nums">
                                    {formatInr(Number((pi.gstInr - invHalfGst).toFixed(2)))}
                                  </td>
                                </tr>
                              </>
                            )}
                            <tr className="bg-vt-surface2 font-display text-sm font-extrabold">
                              <td className="px-3 py-2.5 text-vt-ink">Grand Total (INR)</td>
                              <td className="px-3 py-2.5 text-right tabular-nums text-vt-green">
                                {formatInr(pi.totalInr)}
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-vt-muted">
                        <span>
                          Payment Mode: <b className="text-vt-ink">{modeLabel(pi.paymentMode)}</b>
                        </span>
                        <span>Computer-generated GST Tax Invoice · VandeTrack</span>
                      </div>
                    </div>

                    <div className="no-print flex items-center justify-end gap-2 border-t border-vt-line bg-vt-surface2 px-5 py-3">
                      <button
                        type="button"
                        onClick={() => setPreviewInvoice(null)}
                        className="rounded-full border border-vt-line bg-vt-card px-4 py-1.5 text-xs font-bold text-vt-ink"
                      >
                        Close
                      </button>
                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="inline-flex items-center gap-1.5 rounded-full bg-vt-green px-4 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-vt-green2"
                      >
                        <Printer className="h-3.5 w-3.5" /> Print / Save PDF
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        );
      })()}

      {/* 3. Technician JobSheets (KPI strip, fleet vehicle picker, labeled form, overdue alert, call & reopen) */}
      {section === 'JOBSHEETS' && (() => {
        const todayStr = todayIsoDate();
        const pendingJobs = jobSheets.filter((j) => j.status === 'PENDING').length;
        const inProgJobs = jobSheets.filter((j) => j.status === 'IN_PROGRESS').length;
        const doneJobs = jobSheets.filter((j) => j.status === 'COMPLETED').length;
        const overdueJobs = jobSheets.filter((j) => j.status !== 'COMPLETED' && j.scheduledAt && j.scheduledAt < todayStr).length;
        const jq = jobSearch.trim().toLowerCase();
        const visibleJobs = filteredJobs.filter((j) => {
          if (!jq) return true;
          return (
            j.vehicleReg.toLowerCase().includes(jq) ||
            j.technicianName.toLowerCase().includes(jq) ||
            (j.city || '').toLowerCase().includes(jq) ||
            j.jobType.toLowerCase().includes(jq) ||
            (j.notes || '').toLowerCase().includes(jq)
          );
        });

        return (
          <div className="space-y-4">
            {/* 4-Card KPI Strip */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Total JobSheets</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-vt-ink">{jobSheets.length}</div>
                  <div className="text-[10.5px] font-medium text-vt-muted">
                    {overdueJobs > 0 ? <span className="font-bold text-red-600 dark:text-red-400">{overdueJobs} overdue</span> : 'All on schedule'}
                  </div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-vt-greenSoft text-vt-green">
                  <Wrench className="h-5 w-5" />
                </span>
              </div>
              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Pending</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-[#1976d2] dark:text-blue-400">{pendingJobs}</div>
                  <div className="text-[10.5px] font-medium text-vt-muted">Awaiting dispatch</div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-[#1976d2] dark:bg-blue-950/40 dark:text-blue-400">
                  <FileText className="h-5 w-5" />
                </span>
              </div>
              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">In Progress</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-vt-orange">{inProgJobs}</div>
                  <div className="text-[10.5px] font-medium text-vt-muted">Technician on site</div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-vt-orangeSoft text-vt-orange">
                  <PlayCircle className="h-5 w-5" />
                </span>
              </div>
              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Completed</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-vt-green">{doneJobs}</div>
                  <div className="text-[10.5px] font-medium text-vt-muted">Verified &amp; closed</div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-vt-green dark:bg-emerald-950/40">
                  <CheckCircle2 className="h-5 w-5" />
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[360px_1fr]">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!isValidIndianReg(jobReg)) {
                    setActionErr('Enter a valid Indian vehicle registration number (e.g. RJ14 VT 1001).');
                    return;
                  }
                  if (jobPhone.trim() && !isValidIndianPhone(jobPhone)) {
                    setActionErr('Technician phone must be a valid 10-digit Indian mobile number (starting with 6–9).');
                    return;
                  }
                  void runSafe('create-job', async () => {
                    await onCreateJobSheet({
                      vehicleReg: jobReg.trim().toUpperCase(),
                      jobType,
                      technicianName: jobTech.trim() || undefined,
                      technicianPhone: jobPhone.trim() || undefined,
                      city: jobCity.trim() || undefined,
                      scheduledAt: jobScheduledAt || undefined,
                      notes: jobNotes.trim() || undefined,
                    });
                    setJobReg('');
                    setJobTech('');
                    setJobPhone('');
                    setJobCity('');
                    setJobNotes('');
                  });
                }}
                className="vt-card space-y-3 p-4 sm:p-5"
              >
                <div>
                  <h3 className="font-display text-sm font-bold text-vt-ink">Create Technician JobSheet</h3>
                  <p className="text-[11px] text-vt-muted">Dispatch field installation, SIM swap, wiring, or KYC jobs.</p>
                </div>

                {vehicles.length > 0 && (
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Quick Pick Fleet Vehicle</span>
                    <div className="relative">
                      <select
                        aria-label="Quick pick vehicle for job"
                        value=""
                        onChange={(e) => {
                          if (e.target.value) setJobReg(e.target.value);
                        }}
                        className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3 pr-8 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                      >
                        <option value="">Select from live fleet...</option>
                        {vehicles.map((v) => (
                          <option key={v.id} value={v.regNumber}>
                            {v.regNumber} · {v.alias} ({v.status})
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                    </div>
                  </label>
                )}

                <label className="block space-y-1">
                  <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Vehicle Number *</span>
                  <input
                    required
                    aria-label="Job Vehicle Number"
                    value={jobReg}
                    onChange={(e) => setJobReg(e.target.value.toUpperCase())}
                    placeholder="e.g. RJ14 VT 1001"
                    className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 font-mono text-xs font-bold uppercase text-vt-ink focus:border-vt-green focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Job Type *</span>
                    <div className="relative">
                      <select
                        aria-label="Job Type"
                        value={jobType}
                        onChange={(e) => setJobType(e.target.value)}
                        className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3 pr-8 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                      >
                        {JOB_TYPES.map((j) => (
                          <option key={j} value={j}>
                            {j.replace(/_/g, ' ')}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                    </div>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Scheduled Date *</span>
                    <input
                      type="date"
                      aria-label="Scheduled Date"
                      value={jobScheduledAt}
                      onChange={(e) => setJobScheduledAt(e.target.value)}
                      className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-2.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Technician Name</span>
                  <input
                    aria-label="Technician Name"
                    value={jobTech}
                    onChange={(e) => setJobTech(e.target.value)}
                    placeholder="e.g. Vikram Singh"
                    className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                      Mobile ({jobPhone.length}/10)
                    </span>
                    <div className="flex items-center overflow-hidden rounded-xl border border-vt-line bg-vt-surface2 focus-within:border-vt-green">
                      <span className="border-r border-vt-line px-2 py-2 text-[11px] font-bold text-vt-muted">+91</span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        aria-label="Technician Phone"
                        value={jobPhone}
                        onChange={(e) => setJobPhone(sanitizePhoneInput(e.target.value))}
                        placeholder="9876543210"
                        className="w-full bg-transparent px-2.5 py-2 text-xs font-semibold text-vt-ink focus:outline-none"
                      />
                    </div>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">City</span>
                    <input
                      aria-label="City"
                      value={jobCity}
                      onChange={(e) => setJobCity(e.target.value)}
                      placeholder="e.g. Jaipur"
                      className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Work Order Notes</span>
                  <textarea
                    rows={2}
                    aria-label="Job Notes"
                    value={jobNotes}
                    onChange={(e) => setJobNotes(e.target.value)}
                    placeholder="Installation, relay wiring, or sensor calibration notes..."
                    className="w-full rounded-xl border border-vt-line bg-vt-surface2 p-2.5 text-xs text-vt-ink focus:border-vt-green focus:outline-none"
                  />
                </label>

                <button
                  type="submit"
                  disabled={busyKey === 'create-job'}
                  className="w-full rounded-full bg-vt-green py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-vt-green2 disabled:opacity-50"
                >
                  {busyKey === 'create-job' ? 'Assigning...' : 'Assign JobSheet'}
                </button>
              </form>

              <div className="space-y-3">
                <div className="vt-card flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-1 items-center gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-3 py-1.5 focus-within:border-vt-green sm:max-w-xs">
                    <Search className="h-3.5 w-3.5 text-vt-muted" />
                    <input
                      type="text"
                      aria-label="Search job sheets"
                      value={jobSearch}
                      onChange={(e) => setJobSearch(e.target.value)}
                      placeholder="Search vehicle, technician, city..."
                      className="w-full bg-transparent text-xs text-vt-ink placeholder:text-vt-muted focus:outline-none"
                    />
                    {jobSearch && (
                      <button type="button" onClick={() => setJobSearch('')} aria-label="Clear job search">
                        <X className="h-3.5 w-3.5 text-vt-muted" />
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {([
                      { k: 'ALL', label: 'All', count: jobSheets.length },
                      { k: 'PENDING', label: 'Pending', count: pendingJobs },
                      { k: 'IN_PROGRESS', label: 'In Progress', count: inProgJobs },
                      { k: 'COMPLETED', label: 'Completed', count: doneJobs },
                    ] as const).map((tab) => (
                      <button
                        key={tab.k}
                        type="button"
                        onClick={() => setJobFilter(tab.k)}
                        className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold transition ${
                          jobFilter === tab.k
                            ? 'bg-vt-green text-white shadow-xs'
                            : 'border border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span className={`rounded-full px-1.5 text-[10px] ${jobFilter === tab.k ? 'bg-white/20 text-white' : 'bg-vt-card text-vt-ink'}`}>
                          {tab.count}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {visibleJobs.length === 0 ? (
                  <div className="vt-card p-8 text-center text-xs text-vt-muted">No job sheets match this filter.</div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {visibleJobs.map((j) => {
                      const isOverdue = j.status !== 'COMPLETED' && Boolean(j.scheduledAt) && j.scheduledAt < todayStr;
                      return (
                        <div
                          key={j.id}
                          className={`vt-card flex flex-col justify-between p-4 transition hover:shadow-md ${
                            isOverdue ? 'border-red-200 dark:border-red-900/60' : 'hover:border-vt-green/40'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="rounded-full bg-vt-orangeSoft px-2.5 py-0.5 text-[10px] font-extrabold text-[#b45309] dark:text-amber-300">
                                {j.jobType.replace(/_/g, ' ')}
                              </span>
                              <div className="flex items-center gap-1.5">
                                {isOverdue && (
                                  <span className="rounded-full bg-red-100 px-2 py-0.5 text-[9.5px] font-extrabold text-red-700 dark:bg-red-950/60 dark:text-red-300">
                                    OVERDUE
                                  </span>
                                )}
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                                    j.status === 'COMPLETED'
                                      ? 'bg-vt-greenSoft text-vt-green'
                                      : j.status === 'IN_PROGRESS'
                                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                                        : 'bg-blue-50 text-[#1976d2] dark:bg-blue-950/40 dark:text-blue-300'
                                  }`}
                                >
                                  {j.status.replace(/_/g, ' ')}
                                </span>
                                {onDeleteJobSheet && renderDeleteButton(j.id, `job ${j.vehicleReg}`, () => onDeleteJobSheet(j.id))}
                              </div>
                            </div>

                            <div className="mt-2.5 flex items-center justify-between gap-2">
                              <span className="font-display text-sm font-extrabold text-vt-ink">{j.vehicleReg}</span>
                              <span className={`text-[10.5px] font-semibold ${isOverdue ? 'text-red-600 dark:text-red-400' : 'text-vt-muted'}`}>
                                Due: {j.scheduledAt}
                              </span>
                            </div>

                            <p className="mt-0.5 text-xs text-vt-muted">
                              Tech: <b className="text-vt-ink">{j.technicianName}</b>
                              {j.city ? ` · ${j.city}` : ''}
                            </p>
                            {j.notes && (
                              <p className="mt-2 rounded-xl border border-vt-line bg-vt-surface2 px-2.5 py-2 text-xs text-vt-ink">
                                {j.notes}
                              </p>
                            )}
                          </div>

                          <div className="mt-3.5 flex flex-wrap items-center gap-1.5 border-t border-vt-line pt-3">
                            {j.technicianPhone && (
                              <button
                                type="button"
                                disabled={busyKey === `call-job-${j.id}`}
                                onClick={() =>
                                  void runSafe(`call-job-${j.id}`, () =>
                                    onInitiateCall(j.technicianName, 'DRIVER', j.technicianPhone)
                                  )
                                }
                                title={`Call ${j.technicianName} (${j.technicianPhone})`}
                                className="inline-flex items-center gap-1 rounded-full border border-vt-line bg-vt-surface2 px-2.5 py-1.5 text-[11px] font-bold text-vt-green transition hover:border-vt-green hover:bg-vt-greenSoft"
                              >
                                <PhoneCall className="h-3 w-3" /> Call
                              </button>
                            )}
                            {j.status === 'PENDING' && onUpdateJobStatus && (
                              <button
                                type="button"
                                disabled={busyKey === `job-${j.id}`}
                                onClick={() => void runSafe(`job-${j.id}`, () => onUpdateJobStatus(j.id, 'IN_PROGRESS'))}
                                className="flex-1 rounded-full border border-vt-orange py-1.5 text-[11px] font-bold text-vt-orange transition hover:bg-vt-orange hover:text-white"
                              >
                                Start Job
                              </button>
                            )}
                            {j.status !== 'COMPLETED' ? (
                              <button
                                type="button"
                                disabled={busyKey === `job-done-${j.id}`}
                                onClick={() => void runSafe(`job-done-${j.id}`, () => onCompleteJob(j.id))}
                                className="flex-1 rounded-full bg-vt-green py-1.5 text-[11px] font-bold text-white transition hover:bg-vt-green2 disabled:opacity-50"
                              >
                                Mark Completed
                              </button>
                            ) : (
                              onUpdateJobStatus && (
                                <button
                                  type="button"
                                  disabled={busyKey === `job-reopen-${j.id}`}
                                  onClick={() => void runSafe(`job-reopen-${j.id}`, () => onUpdateJobStatus(j.id, 'IN_PROGRESS'))}
                                  className="flex-1 rounded-full border border-vt-line bg-vt-surface2 py-1.5 text-[11px] font-bold text-vt-muted transition hover:border-vt-orange hover:text-vt-orange"
                                >
                                  Reopen Job
                                </button>
                              )
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* 4. AIS-140 / NavIC Fitment Certificate (Fleet auto-fill, labeled form, copy switcher & compliance status) */}
      {section === 'AIS140' && (() => {
        const todayStr = todayIsoDate();
        const cq = certSearch.trim().toLowerCase();
        const visibleCerts = fitmentCertificates.filter((fc) => {
          if (!cq) return true;
          return (
            fc.certificateNo.toLowerCase().includes(cq) ||
            fc.vehicleReg.toLowerCase().includes(cq) ||
            fc.rtoCode.toLowerCase().includes(cq) ||
            fc.imei.includes(cq)
          );
        });
        const certStatus = (validUntil: string) => {
          if (!validUntil) return { label: 'VALID', cls: 'bg-vt-greenSoft text-vt-green' };
          if (validUntil < todayStr) return { label: 'EXPIRED', cls: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300' };
          const soonDate = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
          if (validUntil <= soonDate) return { label: 'EXPIRING SOON', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' };
          return { label: 'VALID', cls: 'bg-vt-greenSoft text-vt-green' };
        };
        const activeCertStatus = selectedCert ? certStatus(selectedCert.validUntil) : null;

        return (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[370px_1fr]">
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
                  if (!/^\d{15}$/.test(certImei.trim())) {
                    setActionErr('IMEI must be exactly 15 digits.');
                    return;
                  }
                  if (certPan.trim() && !/^[A-Z]{5}\d{4}[A-Z]$/.test(certPan.trim().toUpperCase())) {
                    setActionErr('PAN must follow standard 10-character Indian format (e.g. ABCDE1234F).');
                    return;
                  }
                  if (certAadhaarLast4.trim() && !/^\d{4}$/.test(certAadhaarLast4.trim())) {
                    setActionErr('Aadhaar last 4 must be exactly 4 digits.');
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
                    setCertRto('');
                    setCertImei('');
                    setCertIccid('');
                    setCertChassis('');
                    setCertPan('');
                    setCertAadhaarLast4('');
                    setCertPhotos([]);
                    setCertEngine('');
                  });
                }}
                className="vt-card space-y-2.5 p-4 sm:p-5"
              >
                <div>
                  <h3 className="font-display text-sm font-bold text-vt-ink">Issue AIS-140 / NavIC Certificate</h3>
                  <p className="text-[11px] text-vt-muted">3-copy RTO, Dealer &amp; Customer VLTD fitment certificate.</p>
                </div>

                {vehicles.length > 0 && (
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                      Auto-Fill From Fleet Vehicle
                    </span>
                    <div className="relative">
                      <select
                        aria-label="Auto-fill certificate from fleet vehicle"
                        value=""
                        onChange={(e) => {
                          const v = vehicles.find((x) => x.id === e.target.value);
                          if (!v) return;
                          setCertReg(v.regNumber);
                          setCertImei(v.imei);
                          setCertNavic(Boolean(v.hasNavic || v.isAis140));
                          const m = /^([A-Z]{2})\s*[- ]?(\d{2})/.exec(v.regNumber.toUpperCase());
                          if (m) setCertRto(`${m[1]}-${m[2]}`);
                        }}
                        className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3 pr-8 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                      >
                        <option value="">Pick vehicle to auto-fill Reg, RTO &amp; IMEI...</option>
                        {vehicles.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.regNumber} · IMEI {v.imei} {v.isAis140 ? '(AIS-140)' : ''}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                    </div>
                  </label>
                )}

                <label className="block space-y-1">
                  <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Vehicle Reg # *</span>
                  <input
                    required
                    aria-label="Certificate Vehicle Registration"
                    value={certReg}
                    onChange={(e) => setCertReg(e.target.value.toUpperCase())}
                    placeholder="e.g. RJ14 VT 1001"
                    className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 font-mono text-xs font-bold uppercase text-vt-ink focus:border-vt-green focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">RTO Code *</span>
                    <input
                      required
                      aria-label="RTO Code"
                      value={certRto}
                      onChange={(e) => setCertRto(e.target.value.toUpperCase())}
                      placeholder="RJ-14"
                      className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 font-mono text-xs font-bold uppercase text-vt-ink focus:border-vt-green focus:outline-none"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">SOS Buttons *</span>
                    <input
                      type="number"
                      min={1}
                      max={8}
                      aria-label="SOS Buttons"
                      value={certSos}
                      onChange={(e) => setCertSos(Number(e.target.value))}
                      className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 text-xs font-bold tabular-nums text-vt-ink focus:border-vt-green focus:outline-none"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                    15-Digit Device IMEI * ({certImei.length}/15)
                  </span>
                  <input
                    required
                    maxLength={15}
                    inputMode="numeric"
                    aria-label="15-digit IMEI"
                    value={certImei}
                    onChange={(e) => setCertImei(e.target.value.replace(/\D/g, '').slice(0, 15))}
                    placeholder="860000000001001"
                    className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 font-mono text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">eSIM ICCID (18–22 chars)</span>
                  <input
                    aria-label="eSIM ICCID"
                    value={certIccid}
                    onChange={(e) => setCertIccid(e.target.value.trim())}
                    placeholder="8991000001018812"
                    className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 font-mono text-xs text-vt-ink focus:border-vt-green focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Chassis #</span>
                    <input
                      aria-label="Chassis Number"
                      value={certChassis}
                      onChange={(e) => setCertChassis(e.target.value.toUpperCase())}
                      placeholder="MAT448010..."
                      className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 font-mono text-xs uppercase text-vt-ink focus:border-vt-green focus:outline-none"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Engine #</span>
                    <input
                      aria-label="Engine Number"
                      value={certEngine}
                      onChange={(e) => setCertEngine(e.target.value.toUpperCase())}
                      placeholder="CUM6BT992..."
                      className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 font-mono text-xs uppercase text-vt-ink focus:border-vt-green focus:outline-none"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Vehicle Category</span>
                  <input
                    aria-label="Vehicle Category"
                    value={certCategory}
                    onChange={(e) => setCertCategory(e.target.value)}
                    placeholder="Commercial Goods Vehicle"
                    className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Owner PAN (Opt)</span>
                    <input
                      aria-label="Owner PAN Number"
                      maxLength={10}
                      value={certPan}
                      onChange={(e) => setCertPan(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, ''))}
                      placeholder="ABCDE1234F"
                      className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 font-mono text-xs uppercase text-vt-ink focus:border-vt-green focus:outline-none"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Aadhaar Last 4</span>
                    <input
                      aria-label="Owner Aadhaar Last 4 Digits"
                      inputMode="numeric"
                      maxLength={4}
                      value={certAadhaarLast4}
                      onChange={(e) => setCertAadhaarLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="1234"
                      className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 font-mono text-xs text-vt-ink focus:border-vt-green focus:outline-none"
                    />
                  </label>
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
                  className="w-full rounded-full bg-vt-orange py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-vt-orange2 disabled:opacity-50"
                >
                  {busyKey === 'create-cert' ? 'Issuing...' : 'Generate 3-Copy Certificate'}
                </button>
              </form>

              {/* Issued Certificates Directory */}
              <div className="vt-card space-y-2 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-display text-xs font-bold text-vt-ink">
                    Issued Certificates ({visibleCerts.length})
                  </span>
                </div>
                {fitmentCertificates.length > 1 && (
                  <div className="flex items-center gap-1.5 rounded-xl border border-vt-line bg-vt-surface2 px-2.5 py-1">
                    <Search className="h-3.5 w-3.5 text-vt-muted" />
                    <input
                      type="text"
                      value={certSearch}
                      onChange={(e) => setCertSearch(e.target.value)}
                      placeholder="Search cert #, vehicle, RTO, IMEI..."
                      className="w-full bg-transparent text-[11px] text-vt-ink placeholder:text-vt-muted focus:outline-none"
                    />
                  </div>
                )}
                {visibleCerts.length === 0 ? (
                  <div className="py-4 text-center text-xs text-vt-muted">No certificates match your search.</div>
                ) : (
                  <div className="space-y-1.5">
                    {visibleCerts.map((fc) => {
                      const st = certStatus(fc.validUntil);
                      return (
                        <div
                          key={fc.id}
                          className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 transition ${
                            selectedCert?.id === fc.id
                              ? 'border-vt-green bg-vt-greenSoft/50'
                              : 'border-vt-line bg-vt-surface2 hover:border-vt-green/50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedCertId(fc.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="font-mono text-[11px] font-extrabold text-vt-green">{fc.certificateNo}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-bold text-vt-ink">
                              <span>{fc.vehicleReg}</span>
                              <span className="text-vt-muted">· {fc.rtoCode}</span>
                              <span className={`rounded-full px-1.5 py-0.2 text-[9px] font-extrabold ${st.cls}`}>
                                {st.label}
                              </span>
                            </div>
                          </button>
                          {onDeleteCert && renderDeleteButton(fc.id, fc.certificateNo, () => onDeleteCert(fc.id))}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {selectedCert ? (
              <div className="vt-card h-fit border-2 border-vt-green/35 p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-vt-line pb-4">
                  <div className="flex items-center gap-3">
                    <div className="rounded-lg border border-vt-line bg-white p-1.5">
                      <img src="/images/vandetrack-logo.png" alt="VandeTrack" className="h-9 w-auto" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-base font-extrabold text-vt-green">
                          AIS-140 VLTD FITMENT CERTIFICATE
                        </span>
                        {activeCertStatus && (
                          <span className={`rounded-full px-2 py-0.5 text-[9.5px] font-extrabold ${activeCertStatus.cls}`}>
                            {activeCertStatus.label}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] font-semibold text-vt-muted">
                        {selectedCert.hasNavic ? 'IRNSS / NavIC Compliant' : 'GNSS (GPS) Fitment'} ·{' '}
                        <span className="font-extrabold text-vt-ink">{selectedCertCopy} COPY</span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="no-print inline-flex items-center gap-1.5 rounded-full bg-[#182820] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-vt-green"
                  >
                    <Printer className="h-3.5 w-3.5" /> Print {selectedCertCopy} Copy
                  </button>
                </div>

                {/* Interactive 3-Copy Switcher */}
                <div className="no-print mt-4 flex flex-wrap items-center gap-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-vt-muted">Select Copy:</span>
                  {(['DEALER', 'CUSTOMER', 'DEPARTMENT'] as const).map((copyName) => {
                    const active = selectedCertCopy === copyName;
                    return (
                      <button
                        key={copyName}
                        type="button"
                        onClick={() => setSelectedCertCopy(copyName)}
                        className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[10.5px] font-extrabold transition ${
                          active
                            ? 'bg-vt-green text-white shadow-xs'
                            : 'border border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink'
                        }`}
                      >
                        <CheckCircle2 className="h-3 w-3" /> {copyName} COPY
                      </button>
                    );
                  })}
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 rounded-2xl border border-vt-line bg-vt-surface2/60 p-4 text-xs sm:grid-cols-3">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">Certificate #</span>
                    <div className="mt-0.5 font-mono font-bold text-vt-ink">{selectedCert.certificateNo}</div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">Vehicle Reg #</span>
                    <div className="mt-0.5 font-display font-extrabold text-vt-ink">{selectedCert.vehicleReg}</div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">RTO Code</span>
                    <div className="mt-0.5 font-mono font-bold text-vt-ink">{selectedCert.rtoCode}</div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">Device Model</span>
                    <div className="mt-0.5 font-bold text-vt-ink">{selectedCert.deviceModel}</div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">IMEI</span>
                    <div className="mt-0.5 font-mono font-bold text-vt-ink">{selectedCert.imei}</div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">eSIM ICCID</span>
                    <div className="mt-0.5 font-mono font-bold text-vt-ink">{selectedCert.iccid || '—'}</div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">Chassis #</span>
                    <div className="mt-0.5 font-mono font-bold text-vt-ink">{selectedCert.chassisNumber || '—'}</div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">Engine #</span>
                    <div className="mt-0.5 font-mono font-bold text-vt-ink">{selectedCert.engineNumber || '—'}</div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">SOS &amp; NavIC</span>
                    <div className={`mt-0.5 font-bold ${selectedCert.hasNavic ? 'text-vt-green' : 'text-vt-ink'}`}>
                      {selectedCert.sosCount} SOS · {selectedCert.hasNavic ? 'NavIC YES' : 'GPS Only'}
                    </div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">Vehicle Category</span>
                    <div className="mt-0.5 font-bold text-vt-ink">{selectedCert.vehicleCategory}</div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">Vendor</span>
                    <div className="mt-0.5 font-bold text-vt-ink">{selectedCert.vendorName}</div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">Authorized Dealer</span>
                    <div className="mt-0.5 font-bold text-vt-ink">{selectedCert.dealerName}</div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">Issued On</span>
                    <div className="mt-0.5 font-mono font-bold text-vt-ink">{selectedCert.issuedAt.slice(0, 10)}</div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-vt-muted">Valid Until</span>
                    <div className="mt-0.5 font-mono font-extrabold text-vt-orange">{selectedCert.validUntil}</div>
                  </div>
                  {(selectedCert.panNumber || selectedCert.aadhaarLast4) && (
                    <div>
                      <span className="text-[10px] font-bold uppercase text-vt-muted">Owner KYC</span>
                      <div className="mt-0.5 font-mono font-bold text-vt-ink">
                        {selectedCert.panNumber ? `PAN: ${selectedCert.panNumber}` : ''}
                        {selectedCert.panNumber && selectedCert.aadhaarLast4 ? ' · ' : ''}
                        {selectedCert.aadhaarLast4 ? `Aadhaar: XXXX-${selectedCert.aadhaarLast4}` : ''}
                      </div>
                    </div>
                  )}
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
              </div>
            ) : (
              <div className="vt-card flex items-center justify-center p-12 text-center text-xs text-vt-muted">
                Issue or select an AIS-140 certificate on the left to preview &amp; print its 3 official copies.
              </div>
            )}
          </div>
        );
      })()}

      {/* 5. CRM Enquiries, Click-to-Call, Tickets & Announcements (KPI strip, SLA overdue alerts, labeled forms & Redial) */}
      {section === 'CRM' && (() => {
        const todayStr = todayIsoDate();
        const pipelineVehicles = enquiries.reduce((s, e) => s + (Number(e.vehicleCount) || 0), 0);
        const openTickets = tickets.filter((tk) => tk.status !== 'RESOLVED');
        const slaBreachedCount = openTickets.filter((tk) => tk.slaDueAt && tk.slaDueAt < todayStr).length;

        const eq = enqSearch.trim().toLowerCase();
        const filteredEnquiries = enquiries.filter((e) => {
          if (enqStageFilter !== 'ALL' && e.stage !== enqStageFilter) return false;
          if (!eq) return true;
          return (
            e.leadName.toLowerCase().includes(eq) ||
            (e.company || '').toLowerCase().includes(eq) ||
            (e.city || '').toLowerCase().includes(eq) ||
            e.phone.includes(eq)
          );
        });

        const tq = ticketSearch.trim().toLowerCase();
        const filteredTickets = tickets.filter((tk) => {
          if (ticketStatusFilter !== 'ALL' && tk.status !== ticketStatusFilter) return false;
          if (!tq) return true;
          return (
            tk.ticketNo.toLowerCase().includes(tq) ||
            tk.subject.toLowerCase().includes(tq) ||
            (tk.vehicleReg || '').toLowerCase().includes(tq) ||
            tk.ticketType.toLowerCase().includes(tq)
          );
        });

        return (
          <div className="space-y-4">
            {/* 4-Card CRM KPI Strip */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Enquiry Leads</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-vt-ink">{enquiries.length}</div>
                  <div className="text-[10.5px] font-medium text-vt-muted">
                    {enquiries.filter((e) => e.stage === 'WON').length} won · {enquiries.filter((e) => e.stage !== 'WON').length} active
                  </div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-vt-greenSoft text-vt-green">
                  <Users className="h-5 w-5" />
                </span>
              </div>
              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Pipeline Fleet Size</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-vt-green">{pipelineVehicles}</div>
                  <div className="text-[10.5px] font-medium text-vt-muted">Vehicles across sales leads</div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-vt-green dark:bg-emerald-950/40">
                  <Car className="h-5 w-5" />
                </span>
              </div>
              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Open Tickets</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-vt-orange">{openTickets.length}</div>
                  <div className="text-[10.5px] font-medium text-vt-muted">
                    {slaBreachedCount > 0 ? (
                      <span className="font-bold text-red-600 dark:text-red-400">{slaBreachedCount} SLA overdue</span>
                    ) : (
                      'All SLAs healthy'
                    )}
                  </div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-vt-orangeSoft text-vt-orange">
                  <TicketCheck className="h-5 w-5" />
                </span>
              </div>
              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Calls &amp; Broadcasts</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-[#1976d2] dark:text-blue-400">
                    {callLogs.length}
                  </div>
                  <div className="text-[10.5px] font-medium text-vt-muted">
                    Exotel call logs · {announcements.length} live notice{announcements.length === 1 ? '' : 's'}
                  </div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-[#1976d2] dark:bg-blue-950/40 dark:text-blue-400">
                  <PhoneCall className="h-5 w-5" />
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* Left Column: Enquiry Leads + Call Logs */}
              <div className="space-y-4">
                <div className="vt-card space-y-3 p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-vt-ink">
                      Enquiry Leads &amp; Click-to-Call ({filteredEnquiries.length}/{enquiries.length})
                    </h3>
                    <div className="flex flex-wrap gap-1">
                      {(['ALL', 'NEW', 'CONTACTED', 'DEMO', 'NEGOTIATION', 'WON'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setEnqStageFilter(st)}
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition ${
                            enqStageFilter === st
                              ? 'bg-vt-green text-white'
                              : 'border border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>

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
                      className="grid grid-cols-2 gap-2.5 rounded-2xl border border-vt-line bg-vt-surface2/60 p-3"
                    >
                      <label className="block space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-vt-muted">Lead Name *</span>
                        <input
                          required
                          aria-label="Lead Name"
                          placeholder="e.g. Rajesh Sharma"
                          value={enqName}
                          onChange={(e) => setEnqName(e.target.value)}
                          className="w-full rounded-xl border border-vt-line bg-vt-card px-3 py-1.5 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-vt-muted">
                          Mobile * ({enqPhone.length}/10)
                        </span>
                        <div className="flex items-center overflow-hidden rounded-xl border border-vt-line bg-vt-card focus-within:border-vt-green">
                          <span className="border-r border-vt-line px-2 py-1.5 text-[11px] font-bold text-vt-muted">+91</span>
                          <input
                            required
                            type="tel"
                            inputMode="numeric"
                            maxLength={10}
                            aria-label="Lead Phone"
                            placeholder="9876543210"
                            value={enqPhone}
                            onChange={(e) => setEnqPhone(sanitizePhoneInput(e.target.value))}
                            className="w-full bg-transparent px-2.5 py-1.5 text-xs font-semibold text-vt-ink focus:outline-none"
                          />
                        </div>
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-vt-muted">Company</span>
                        <input
                          aria-label="Company"
                          placeholder="e.g. Apex Cold Logistics"
                          value={enqCompany}
                          onChange={(e) => setEnqCompany(e.target.value)}
                          className="w-full rounded-xl border border-vt-line bg-vt-card px-3 py-1.5 text-xs text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>
                      <div className="grid grid-cols-[1fr_78px] gap-2">
                        <label className="block space-y-1">
                          <span className="text-[10px] font-bold uppercase tracking-wide text-vt-muted">City</span>
                          <input
                            aria-label="City"
                            placeholder="Indore"
                            value={enqCity}
                            onChange={(e) => setEnqCity(e.target.value)}
                            className="w-full rounded-xl border border-vt-line bg-vt-card px-3 py-1.5 text-xs text-vt-ink focus:border-vt-green focus:outline-none"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[10px] font-bold uppercase tracking-wide text-vt-muted">Vehicles *</span>
                          <input
                            type="number"
                            min={1}
                            max={10000}
                            aria-label="Vehicle Count"
                            value={enqVehCount}
                            onChange={(e) => setEnqVehCount(Number(e.target.value))}
                            className="w-full rounded-xl border border-vt-line bg-vt-card px-2.5 py-1.5 text-xs font-bold tabular-nums text-vt-ink focus:border-vt-green focus:outline-none"
                          />
                        </label>
                      </div>
                      <button
                        type="submit"
                        disabled={busyKey === 'create-enq'}
                        className="col-span-2 rounded-full bg-vt-green py-2 text-xs font-bold text-white shadow-sm transition hover:bg-vt-green2 disabled:opacity-50"
                      >
                        {busyKey === 'create-enq' ? 'Saving...' : 'Add Enquiry Lead'}
                      </button>
                    </form>
                  )}

                  {enquiries.length > 0 && (
                    <div className="flex items-center gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-3 py-1.5 focus-within:border-vt-green">
                      <Search className="h-3.5 w-3.5 text-vt-muted" />
                      <input
                        type="text"
                        aria-label="Search enquiry leads"
                        value={enqSearch}
                        onChange={(e) => setEnqSearch(e.target.value)}
                        placeholder="Search lead name, company, city, or phone..."
                        className="w-full bg-transparent text-xs text-vt-ink placeholder:text-vt-muted focus:outline-none"
                      />
                    </div>
                  )}

                  {filteredEnquiries.length === 0 ? (
                    <p className="py-4 text-center text-xs text-vt-muted">No enquiry leads match this filter.</p>
                  ) : (
                    <div className="space-y-2">
                      {filteredEnquiries.map((e) => (
                        <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-vt-line bg-vt-surface2 p-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-vt-ink">
                              {e.leadName}
                              {e.company ? <span className="font-semibold text-vt-muted"> · {e.company}</span> : ''}
                            </div>
                            <div className="mt-0.5 text-[11px] text-vt-muted">
                              {e.city || '—'} · <b className="text-vt-ink">{e.vehicleCount} vehicles</b> · {e.phone}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {onUpdateEnquiryStage ? (
                              <div className="relative">
                                <select
                                  aria-label={`Stage for ${e.leadName}`}
                                  value={e.stage}
                                  onChange={(ev) =>
                                    void runSafe(`enq-${e.id}`, () =>
                                      onUpdateEnquiryStage(e.id, ev.target.value as EnquiryLead['stage'])
                                    )
                                  }
                                  className="cursor-pointer appearance-none rounded-full border border-vt-line bg-vt-card py-1 pl-2.5 pr-6 text-[10px] font-extrabold text-vt-ink focus:border-vt-green focus:outline-none"
                                >
                                  {(['NEW', 'CONTACTED', 'DEMO', 'NEGOTIATION', 'WON'] as const).map((st) => (
                                    <option key={st} value={st}>
                                      {st}
                                    </option>
                                  ))}
                                </select>
                                <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-vt-muted" />
                              </div>
                            ) : (
                              <span className="rounded-full bg-vt-card px-2 py-0.5 text-[10px] font-bold text-vt-muted">{e.stage}</span>
                            )}
                            <button
                              type="button"
                              onClick={() => void runSafe(`call-enq-${e.id}`, () => onInitiateCall(e.leadName, 'ENQUIRY', e.phone))}
                              className="inline-flex items-center gap-1 rounded-full bg-vt-green px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-vt-green2"
                            >
                              <PhoneCall className="h-3 w-3" /> Call
                            </button>
                            {onDeleteEnquiry && renderDeleteButton(e.id, `lead ${e.leadName}`, () => onDeleteEnquiry(e.id))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Recent Call Logs Card with Quick Redial */}
                <div className="vt-card space-y-2.5 p-4 sm:p-5">
                  <div className="flex items-center justify-between">
                    <h4 className="font-display text-sm font-bold text-vt-ink">Recent Call Logs (Exotel · {callLogs.length})</h4>
                  </div>
                  {callLogs.length === 0 ? (
                    <p className="py-3 text-center text-xs text-vt-muted">No call logs yet.</p>
                  ) : (
                    <div className="divide-y divide-vt-line">
                      {callLogs.slice(0, 8).map((cl) => (
                        <div key={cl.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-vt-ink">{cl.contactName}</span>
                              <span className="rounded-full bg-vt-surface2 px-1.5 py-0.2 text-[9px] font-extrabold text-vt-muted ring-1 ring-vt-line">
                                {cl.contactType}
                              </span>
                              {cl.phone && <span className="font-mono text-[10px] text-vt-muted">{cl.phone}</span>}
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-vt-muted">{cl.outcome}</div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="text-[10px] font-semibold text-vt-muted">{formatAgo(cl.createdAt)}</span>
                            {cl.phone && (
                              <button
                                type="button"
                                disabled={busyKey === `redial-${cl.id}`}
                                onClick={() =>
                                  void runSafe(`redial-${cl.id}`, () =>
                                    onInitiateCall(cl.contactName, cl.contactType, cl.phone)
                                  )
                                }
                                title={`Redial ${cl.contactName}`}
                                className="inline-flex items-center gap-1 rounded-full border border-vt-line bg-vt-surface2 px-2 py-1 text-[10px] font-bold text-vt-green hover:border-vt-green hover:bg-vt-greenSoft"
                              >
                                <PhoneCall className="h-2.5 w-2.5" /> Redial
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Support Tickets (with SLA Overdue Alerts) + Broadcast Announcements */}
              <div className="space-y-4">
                <div className="vt-card space-y-3 p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-vt-ink">
                      Support Tickets ({filteredTickets.length}/{tickets.length})
                    </h3>
                    <div className="flex flex-wrap gap-1">
                      {(['ALL', 'OPEN', 'ASSIGNED', 'RESOLVED'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setTicketStatusFilter(st)}
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition ${
                            ticketStatusFilter === st
                              ? 'bg-vt-green text-white'
                              : 'border border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void runSafe('create-tkt', async () => {
                        await onCreateTicket(ticketSub.trim(), ticketType, ticketVehReg.trim() || undefined);
                        setTicketSub('');
                        setTicketVehReg('');
                      });
                    }}
                    className="space-y-2.5 rounded-2xl border border-vt-line bg-vt-surface2/60 p-3"
                  >
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-vt-muted">Category *</span>
                        <div className="relative">
                          <select
                            aria-label="Ticket Type"
                            value={ticketType}
                            onChange={(e) => setTicketType(e.target.value)}
                            className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-card py-1.5 pl-3 pr-7 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                          >
                            {TICKET_TYPES.map((tt) => (
                              <option key={tt} value={tt}>
                                {tt.replace(/_/g, ' ')}
                              </option>
                            ))}
                          </select>
                          <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                        </div>
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-vt-muted">Vehicle Reg (Opt)</span>
                        <input
                          list="vt-hub-vehicle-list"
                          aria-label="Ticket Vehicle Reg"
                          placeholder="e.g. RJ14 VT 9555"
                          value={ticketVehReg}
                          onChange={(e) => setTicketVehReg(e.target.value.toUpperCase())}
                          className="w-full rounded-xl border border-vt-line bg-vt-card px-3 py-1.5 font-mono text-xs uppercase text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>
                    </div>
                    <div className="flex gap-2">
                      <input
                        required
                        aria-label="Ticket Subject"
                        value={ticketSub}
                        onChange={(e) => setTicketSub(e.target.value)}
                        placeholder="Describe issue (e.g., Tracker offline in Bagru area)..."
                        className="flex-1 rounded-xl border border-vt-line bg-vt-card px-3.5 py-2 text-xs text-vt-ink focus:border-vt-green focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busyKey === 'create-tkt'}
                        className="rounded-full bg-vt-green px-4 text-xs font-bold text-white shadow-sm hover:bg-vt-green2 disabled:opacity-50"
                      >
                        Raise
                      </button>
                    </div>
                  </form>

                  {tickets.length > 0 && (
                    <div className="flex items-center gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-3 py-1.5 focus-within:border-vt-green">
                      <Search className="h-3.5 w-3.5 text-vt-muted" />
                      <input
                        type="text"
                        aria-label="Search tickets"
                        value={ticketSearch}
                        onChange={(e) => setTicketSearch(e.target.value)}
                        placeholder="Search ticket #, subject, or vehicle..."
                        className="w-full bg-transparent text-xs text-vt-ink placeholder:text-vt-muted focus:outline-none"
                      />
                    </div>
                  )}

                  {filteredTickets.length === 0 ? (
                    <p className="py-4 text-center text-xs text-vt-muted">No support tickets match this filter.</p>
                  ) : (
                    <div className="space-y-2">
                      {filteredTickets.slice(0, 10).map((tk) => {
                        const slaBreached = tk.status !== 'RESOLVED' && Boolean(tk.slaDueAt) && tk.slaDueAt < todayStr;
                        return (
                          <div
                            key={tk.id}
                            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs ${
                              slaBreached
                                ? 'border-red-200 bg-red-50/40 dark:border-red-900/60 dark:bg-red-950/20'
                                : 'border-vt-line bg-vt-surface2'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-bold text-vt-green">{tk.ticketNo}</span>
                                <span className="font-bold text-vt-ink">{tk.subject}</span>
                                {slaBreached && (
                                  <span className="rounded-full bg-red-600 px-1.5 py-0.2 text-[9px] font-extrabold text-white">
                                    SLA OVERDUE
                                  </span>
                                )}
                              </div>
                              <div className={`mt-0.5 text-[10.5px] ${slaBreached ? 'font-semibold text-red-700 dark:text-red-300' : 'text-vt-muted'}`}>
                                {tk.ticketType.replace(/_/g, ' ')}
                                {tk.vehicleReg ? ` · ${tk.vehicleReg}` : ''} · SLA: {tk.slaDueAt}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {onUpdateTicketStatus ? (
                                <div className="relative">
                                  <select
                                    aria-label={`Status for ${tk.ticketNo}`}
                                    value={tk.status}
                                    onChange={(ev) =>
                                      void runSafe(`tkt-${tk.id}`, () =>
                                        onUpdateTicketStatus(tk.id, ev.target.value as 'OPEN' | 'ASSIGNED' | 'RESOLVED')
                                      )
                                    }
                                    className="cursor-pointer appearance-none rounded-full border border-vt-line bg-vt-card py-1 pl-2.5 pr-6 text-[10px] font-extrabold text-vt-ink focus:border-vt-green focus:outline-none"
                                  >
                                    <option value="OPEN">OPEN</option>
                                    <option value="ASSIGNED">ASSIGNED</option>
                                    <option value="RESOLVED">RESOLVED</option>
                                  </select>
                                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-vt-muted" />
                                </div>
                              ) : (
                                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${tk.status === 'RESOLVED' ? 'bg-vt-greenSoft text-vt-green' : 'bg-vt-orangeSoft text-[#b45309]'}`}>
                                  {tk.status}
                                </span>
                              )}
                              {onDeleteTicket && renderDeleteButton(tk.id, tk.ticketNo, () => onDeleteTicket(tk.id))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="vt-card space-y-3 p-4 sm:p-5">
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
                    className="space-y-2.5"
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_140px]">
                      <label className="block space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-vt-muted">Headline *</span>
                        <input
                          required
                          aria-label="Announcement Headline"
                          value={annTitle}
                          onChange={(e) => setAnnTitle(e.target.value)}
                          placeholder="e.g. AIS-140 Renewal Offer"
                          className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-vt-muted">Audience *</span>
                        <div className="relative">
                          <select
                            aria-label="Announcement Audience"
                            value={annScope}
                            onChange={(e) => setAnnScope(e.target.value as Announcement['targetScope'])}
                            className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3 pr-7 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                          >
                            <option value="ALL_TRANSPORTERS">All Partners</option>
                            <option value="DEALERS">Dealers Only</option>
                            <option value="CLIENTS">Clients Only</option>
                          </select>
                          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                        </div>
                      </label>
                    </div>
                    <label className="block space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-vt-muted">Message</span>
                      <textarea
                        rows={2}
                        aria-label="Announcement Body"
                        value={annBody}
                        onChange={(e) => setAnnBody(e.target.value)}
                        placeholder="Message visible to targeted dealers and users..."
                        className="w-full rounded-xl border border-vt-line bg-vt-surface2 p-2.5 text-xs text-vt-ink focus:border-vt-green focus:outline-none"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={busyKey === 'create-ann'}
                      className="w-full rounded-full bg-vt-orange py-2 text-xs font-bold text-white shadow-sm transition hover:bg-vt-orange2 disabled:opacity-50"
                    >
                      Push Live Announcement
                    </button>
                  </form>
                  {announcements.length > 0 && (
                    <div className="space-y-1.5 border-t border-vt-line pt-2.5">
                      {announcements.slice(0, 5).map((ann) => (
                        <div key={ann.id} className="flex items-start justify-between gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold text-vt-ink">{ann.title}</div>
                            {ann.body && <div className="mt-0.5 text-[11px] leading-relaxed text-vt-muted">{ann.body}</div>}
                            <div className="mt-1 text-[10px] font-bold text-vt-orange">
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

            <datalist id="vt-hub-vehicle-list">
              {vehicles.map((v) => (
                <option key={v.id} value={v.regNumber}>
                  {v.alias}
                </option>
              ))}
            </datalist>
          </div>
        );
      })()}

      {/* 6. RBAC Role & Authority Matrix (Real live counts, CRUD editor, API-guarded badges & user assignment) */}
      {section === 'ROLES' && (() => {
        const SCOPE_BADGE: Record<string, string> = {
          ADMIN: 'bg-vt-greenSoft text-vt-green border-emerald-200 dark:border-emerald-800/60',
          TRANSPORTER: 'bg-vt-orangeSoft text-[#b45309] border-orange-200 dark:text-amber-300 dark:border-orange-800/60',
          USER: 'bg-blue-50 text-[#1976d2] border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/60',
          TECHNICIAN: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800/60',
          SUPPORT: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800/60',
        };
        const q = roleSearch.trim().toLowerCase();
        const filteredRoles = roles.filter((r) => {
          if (roleScopeFilter !== 'ALL' && r.scope !== roleScopeFilter) return false;
          if (!q) return true;
          return (
            r.name.toLowerCase().includes(q) ||
            (r.description || '').toLowerCase().includes(q) ||
            r.scope.toLowerCase().includes(q) ||
            r.authorities.some(
              (a) => a.toLowerCase().includes(q) || formatAuthorityLabel(a).toLowerCase().includes(q)
            )
          );
        });
        const totalAssignedUsers = users.length > 0 ? users.length : roles.reduce((s, r) => s + r.userCount, 0);
        const apiGuardedCount = authorityCatalog.filter((a) => a.enforcedOnApi).length;
        const tenantNameById = new Map(tenants.map((t) => [t.id, t.name]));

        return (
          <div className="space-y-4">
            {/* KPI Summary Strip */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Defined Roles</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-vt-ink">{roles.length}</div>
                  <div className="text-[10.5px] font-medium text-vt-muted">
                    {roles.filter((r) => r.isSystem).length} system · {roles.filter((r) => !r.isSystem).length} custom
                  </div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-vt-greenSoft text-vt-green">
                  <Shield className="h-5 w-5" />
                </span>
              </div>

              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Active User Accounts</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-vt-green">{totalAssignedUsers}</div>
                  <div className="text-[10.5px] font-medium text-vt-muted">Live count from user directory</div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-vt-green dark:bg-emerald-950/40">
                  <Users className="h-5 w-5" />
                </span>
              </div>

              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">API-Guarded Rules</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-[#1976d2] dark:text-blue-400">
                    {apiGuardedCount}
                  </div>
                  <div className="text-[10.5px] font-medium text-vt-muted">Enforced live on Express routes</div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-[#1976d2] dark:bg-blue-950/40 dark:text-blue-400">
                  <Lock className="h-5 w-5" />
                </span>
              </div>

              <div className="vt-card flex items-center justify-between p-3.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-vt-muted">Authority Catalog</div>
                  <div className="mt-1 font-display text-2xl font-extrabold tabular-nums text-vt-orange">
                    {authorityCatalog.length}
                  </div>
                  <div className="text-[10.5px] font-medium text-vt-muted">Live synced on save</div>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-vt-orangeSoft text-vt-orange">
                  <ShieldCheck className="h-5 w-5" />
                </span>
              </div>
            </div>

            {/* Search, Scope Filter & + New Role Toolbar */}
            <div className="vt-card flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-1 items-center gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 focus-within:border-vt-green sm:max-w-sm">
                <Search className="h-4 w-4 shrink-0 text-vt-muted" />
                <input
                  type="text"
                  aria-label="Search roles or permissions"
                  value={roleSearch}
                  onChange={(e) => setRoleSearch(e.target.value)}
                  placeholder="Search role name, scope, or permission..."
                  className="w-full bg-transparent text-xs font-medium text-vt-ink placeholder:text-vt-muted focus:outline-none"
                />
                {roleSearch && (
                  <button type="button" onClick={() => setRoleSearch('')} aria-label="Clear role search">
                    <X className="h-3.5 w-3.5 text-vt-muted hover:text-vt-ink" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(['ALL', 'ADMIN', 'TRANSPORTER', 'USER', 'TECHNICIAN', 'SUPPORT'] as const).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => setRoleScopeFilter(sc)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
                      roleScopeFilter === sc
                        ? 'bg-vt-green text-white shadow-xs'
                        : 'border border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink'
                    }`}
                  >
                    {sc === 'ALL' ? 'All Scopes' : sc}
                  </button>
                ))}

                {canManageRoles && onCreateRole && (
                  <button
                    type="button"
                    onClick={() => openCreateRoleModal()}
                    className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-vt-green px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-vt-green2 sm:ml-2"
                  >
                    <Plus className="h-3.5 w-3.5" /> New Role
                  </button>
                )}
              </div>
            </div>

            {/* Role Cards Grid */}
            {filteredRoles.length === 0 ? (
              <div className="vt-card p-10 text-center text-xs font-medium text-vt-muted">
                No RBAC roles match your current search or scope filter.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
                {filteredRoles.map((r) => {
                  const isExpanded = Boolean(expandedRoleIds[r.id]);
                  const visibleAuths = isExpanded ? r.authorities : r.authorities.slice(0, 6);
                  const remaining = Math.max(0, r.authorities.length - visibleAuths.length);
                  const guardedInRole = r.authorities.filter((a) => authorityMap.get(a)?.enforcedOnApi).length;
                  const scopeStyle = SCOPE_BADGE[r.scope] || 'bg-vt-surface2 text-vt-muted border-vt-line';

                  return (
                    <div
                      key={r.id}
                      className="vt-card flex flex-col justify-between p-4 transition hover:border-vt-green/40 hover:shadow-md"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="font-display text-sm font-bold text-vt-ink">{r.name}</h3>
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                                  r.isSystem
                                    ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                    : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                                }`}
                              >
                                {r.isSystem ? 'System' : 'Custom'}
                              </span>
                            </div>
                            {r.description && (
                              <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-vt-muted">
                                {r.description}
                              </p>
                            )}
                          </div>
                          <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${scopeStyle}`}>
                            {r.scope}
                          </span>
                        </div>

                        {/* Live Real Counts Bar */}
                        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-2.5 py-1.5 text-[11px]">
                          <span className="inline-flex items-center gap-1 font-bold text-vt-ink">
                            <Users className="h-3.5 w-3.5 text-vt-green" />
                            {r.userCount} {r.userCount === 1 ? 'active user' : 'active users'}
                          </span>
                          <span className="text-vt-line">·</span>
                          <span className="font-semibold text-vt-muted">
                            {r.authorities.length} {r.authorities.length === 1 ? 'permission' : 'permissions'}
                          </span>
                          {guardedInRole > 0 && (
                            <>
                              <span className="text-vt-line">·</span>
                              <span className="inline-flex items-center gap-0.5 font-bold text-vt-green">
                                <ShieldCheck className="h-3 w-3" /> {guardedInRole} API-guarded
                              </span>
                            </>
                          )}
                        </div>

                        {/* Clean Human-Readable Permission Chips */}
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {visibleAuths.map((code) => {
                            const meta = authorityMap.get(code);
                            const guarded = Boolean(meta?.enforcedOnApi);
                            return (
                              <span
                                key={code}
                                title={`${code}${meta?.description ? ` — ${meta.description}` : ''}`}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-semibold ${
                                  guarded
                                    ? 'border-emerald-200/90 bg-emerald-50/70 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/35 dark:text-emerald-300'
                                    : 'border-vt-line bg-vt-surface2 text-vt-ink'
                                }`}
                              >
                                {guarded && <ShieldCheck className="h-2.5 w-2.5 shrink-0 text-vt-green" />}
                                <span>{formatAuthorityLabel(code)}</span>
                              </span>
                            );
                          })}
                          {remaining > 0 && (
                            <button
                              type="button"
                              onClick={() => setExpandedRoleIds((p) => ({ ...p, [r.id]: true }))}
                              className="rounded-lg border border-dashed border-vt-line px-2 py-0.5 text-[10.5px] font-bold text-vt-green hover:bg-vt-greenSoft"
                            >
                              +{remaining} more
                            </button>
                          )}
                          {isExpanded && r.authorities.length > 6 && (
                            <button
                              type="button"
                              onClick={() => setExpandedRoleIds((p) => ({ ...p, [r.id]: false }))}
                              className="rounded-lg border border-vt-line px-2 py-0.5 text-[10.5px] font-bold text-vt-muted hover:text-vt-ink"
                            >
                              Show less
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Card Footer Actions */}
                      <div className="mt-4 flex items-center justify-between gap-2 border-t border-vt-line pt-3">
                        {canManageRoles && onUpdateRole ? (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditRoleModal(r)}
                              className="inline-flex items-center gap-1.5 rounded-full bg-vt-greenSoft px-3 py-1.5 text-[11px] font-bold text-vt-green transition hover:bg-vt-green hover:text-white"
                            >
                              <Pencil className="h-3 w-3" /> Edit Permissions
                            </button>
                            <div className="flex items-center gap-1.5">
                              {onCreateRole && (
                                <button
                                  type="button"
                                  onClick={() => openCreateRoleModal(r)}
                                  title={`Clone ${r.name}`}
                                  className="inline-flex items-center gap-1 rounded-full border border-vt-line bg-vt-surface2 px-2.5 py-1 text-[10.5px] font-bold text-vt-muted transition hover:text-vt-ink"
                                >
                                  <Copy className="h-3 w-3" /> Clone
                                </button>
                              )}
                              {!r.isSystem && onDeleteRole && (
                                renderDeleteButton(r.id, r.name, () => onDeleteRole(r.id))
                              )}
                            </div>
                          </>
                        ) : (
                          <span className="text-[10.5px] font-medium text-vt-muted">
                            Super Admin required to modify roles
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Real User Accounts & Live Role Assignment Table */}
            <div className="vt-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-vt-line bg-vt-surface2 px-4 py-3">
                <div>
                  <h3 className="font-display text-sm font-bold text-vt-ink">
                    Active User Accounts &amp; Role Assignment
                  </h3>
                  <p className="text-[11px] text-vt-muted">
                    Real user accounts in your tenant hierarchy. Role changes immediately synchronize live API permissions.
                  </p>
                </div>
                <span className="rounded-full border border-vt-line bg-vt-card px-2.5 py-0.5 text-[11px] font-bold text-vt-ink">
                  {users.length} {users.length === 1 ? 'account' : 'accounts'}
                </span>
              </div>

              {users.length === 0 ? (
                <div className="p-6 text-center text-xs text-vt-muted">
                  No user accounts visible in your current scope.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-vt-line bg-vt-surface2/60 text-[10px] font-bold uppercase tracking-wider text-vt-muted">
                      <tr>
                        <th className="px-4 py-2.5">User</th>
                        <th className="px-4 py-2.5">Organization</th>
                        <th className="px-4 py-2.5">Assigned Role</th>
                        <th className="px-4 py-2.5">Effective Permissions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-vt-line">
                      {users.map((u) => {
                        const isSelf = currentUserId === u.id;
                        const roleObj = roles.find((r) => r.id === u.roleId);
                        return (
                          <tr key={u.id} className="hover:bg-vt-surface2/50">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2">
                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-vt-greenSoft font-display text-xs font-extrabold text-vt-green">
                                  {(u.name || u.email).trim().slice(0, 2).toUpperCase()}
                                </span>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 font-bold text-vt-ink">
                                    <span className="truncate">{u.name}</span>
                                    {isSelf && (
                                      <span className="rounded-full bg-vt-greenSoft px-1.5 py-0.2 text-[9px] font-extrabold text-vt-green">
                                        YOU
                                      </span>
                                    )}
                                  </div>
                                  <div className="truncate text-[11px] text-vt-muted">{u.email}</div>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3 font-semibold text-vt-ink">
                              {tenantNameById.get(u.tenantId) || u.tenantId}
                            </td>
                            <td className="px-4 py-3">
                              {canManageRoles && onAssignUserRole ? (
                                <div className="relative inline-block">
                                  <select
                                    aria-label={`Role for ${u.name}`}
                                    disabled={busyKey === `assign-${u.id}`}
                                    value={u.roleId}
                                    onChange={(e) => {
                                      const nextRoleId = e.target.value;
                                      void runSafe(`assign-${u.id}`, async () => {
                                        await onAssignUserRole(u.id, nextRoleId);
                                      });
                                    }}
                                    className="cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-card py-1.5 pl-3 pr-8 text-xs font-bold text-vt-ink focus:border-vt-green focus:outline-none disabled:opacity-50"
                                  >
                                    {!roleObj && <option value={u.roleId}>{u.roleId} (Legacy)</option>}
                                    {roles.map((r) => (
                                      <option key={r.id} value={r.id}>
                                        {r.name} ({r.scope})
                                      </option>
                                    ))}
                                  </select>
                                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                                </div>
                              ) : (
                                <span className="rounded-full bg-vt-greenSoft px-2.5 py-1 text-[11px] font-bold text-vt-green">
                                  {roleObj?.name || u.roleId}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <span className="font-display font-bold text-vt-ink">{u.authorities.length}</span>
                              <span className="ml-1 text-[11px] text-vt-muted">
                                {u.authorities.includes('ALL_AUTHORITIES') ? '· Full Super Admin' : 'authorities'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Interactive Create / Edit Role & Permission Matrix Modal */}
            {roleModalOpen && (
              <div
                className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-5"
                onClick={() => setRoleModalOpen(false)}
              >
                <div
                  className="vt-card flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between border-b border-vt-line bg-vt-surface2 px-5 py-3.5">
                    <div>
                      <h3 className="font-display text-base font-bold text-vt-ink">
                        {editingRoleId ? `Edit Role Permissions — ${roleFormName}` : 'Create Custom RBAC Role'}
                      </h3>
                      <p className="text-[11px] text-vt-muted">
                        Toggle granular authorities below. Changes sync immediately to all users assigned to this role.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRoleModalOpen(false)}
                      aria-label="Close role editor"
                      className="rounded-full p-1.5 text-vt-muted hover:bg-vt-card hover:text-vt-ink"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex-1 space-y-4 overflow-y-auto p-5">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className="block space-y-1 sm:col-span-2">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">Role Name *</span>
                        <input
                          type="text"
                          value={roleFormName}
                          onChange={(e) => setRoleFormName(e.target.value)}
                          placeholder="e.g. Regional Operations Manager"
                          className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-sm font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">Role Scope *</span>
                        <div className="relative">
                          <select
                            disabled={editingRoleId === 'role-admin'}
                            value={roleFormScope}
                            onChange={(e) => {
                              const next = e.target.value as typeof roleFormScope;
                              setRoleFormScope(next);
                              if (next !== 'ADMIN') {
                                setRoleFormAuths((prev) => prev.filter((a) => a !== 'ALL_AUTHORITIES'));
                              }
                            }}
                            className="w-full cursor-pointer appearance-none rounded-xl border border-vt-line bg-vt-surface2 py-2 pl-3.5 pr-8 text-sm font-semibold text-vt-ink focus:border-vt-green focus:outline-none disabled:opacity-60"
                          >
                            <option value="ADMIN">ADMIN</option>
                            <option value="TRANSPORTER">TRANSPORTER</option>
                            <option value="USER">USER</option>
                            <option value="TECHNICIAN">TECHNICIAN</option>
                            <option value="SUPPORT">SUPPORT</option>
                          </select>
                          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-vt-muted" />
                        </div>
                      </label>
                    </div>

                    <label className="block space-y-1">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">Description</span>
                      <input
                        type="text"
                        value={roleFormDesc}
                        onChange={(e) => setRoleFormDesc(e.target.value)}
                        placeholder="Short description of what this role is allowed to manage"
                        className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 text-xs font-medium text-vt-ink focus:border-vt-green focus:outline-none"
                      />
                    </label>

                    {/* Permission Search + Selected Count */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-1 items-center gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-3 py-1.5 focus-within:border-vt-green">
                        <Search className="h-3.5 w-3.5 text-vt-muted" />
                        <input
                          type="text"
                          value={permSearch}
                          onChange={(e) => setPermSearch(e.target.value)}
                          placeholder="Filter permissions by name, code, or module..."
                          className="w-full bg-transparent text-xs text-vt-ink placeholder:text-vt-muted focus:outline-none"
                        />
                      </div>
                      <span className="rounded-full bg-vt-greenSoft px-3 py-1 text-[11px] font-bold text-vt-green">
                        {roleFormAuths.length} selected
                      </span>
                    </div>

                    {/* Grouped Permission Matrix */}
                    <div className="space-y-3">
                      {authorityGroups.map(([cat, items]) => {
                        const selectableCodes = items
                          .filter((it) => !(it.code === 'ALL_AUTHORITIES' && roleFormScope !== 'ADMIN'))
                          .map((it) => it.code);
                        const allSelected =
                          selectableCodes.length > 0 && selectableCodes.every((c) => roleFormAuths.includes(c));

                        return (
                          <div key={cat} className="rounded-2xl border border-vt-line bg-vt-surface2/60 p-3.5">
                            <div className="mb-2.5 flex items-center justify-between gap-2">
                              <span className="font-display text-xs font-extrabold uppercase tracking-wider text-vt-ink">
                                {cat}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  if (allSelected) {
                                    setRoleFormAuths((prev) =>
                                      prev.filter(
                                        (c) =>
                                          !selectableCodes.includes(c) ||
                                          (editingRoleId === 'role-admin' && c === 'ALL_AUTHORITIES')
                                      )
                                    );
                                  } else {
                                    setRoleFormAuths((prev) => Array.from(new Set([...prev, ...selectableCodes])));
                                  }
                                }}
                                className="text-[11px] font-bold text-vt-green hover:underline"
                              >
                                {allSelected ? 'Clear group' : 'Select all'}
                              </button>
                            </div>

                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {items.map((item) => {
                                const checked = roleFormAuths.includes(item.code);
                                const lockedSuperAdmin = editingRoleId === 'role-admin' && item.code === 'ALL_AUTHORITIES';
                                const disallowedScope = item.code === 'ALL_AUTHORITIES' && roleFormScope !== 'ADMIN';
                                const disabled = lockedSuperAdmin || disallowedScope;

                                return (
                                  <label
                                    key={item.code}
                                    className={`flex items-start gap-2.5 rounded-xl border p-2.5 transition ${
                                      disabled
                                        ? 'cursor-not-allowed border-vt-line bg-vt-surface2 opacity-60'
                                        : checked
                                          ? 'cursor-pointer border-vt-green bg-vt-greenSoft/50'
                                          : 'cursor-pointer border-vt-line bg-vt-card hover:border-vt-green/50'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      disabled={disabled}
                                      onChange={() => {
                                        if (disabled) return;
                                        setRoleFormAuths((prev) =>
                                          prev.includes(item.code)
                                            ? prev.filter((c) => c !== item.code)
                                            : [...prev, item.code]
                                        );
                                      }}
                                      className="mt-0.5 h-4 w-4 rounded accent-[#0e7a3d]"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-xs font-bold text-vt-ink">{item.label}</span>
                                        <span
                                          className={`rounded-full px-1.5 py-0.2 text-[9px] font-extrabold ${
                                            item.enforcedOnApi
                                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                          }`}
                                        >
                                          {item.enforcedOnApi ? 'API Guarded' : 'UI Scope'}
                                        </span>
                                      </div>
                                      <p className="mt-0.5 text-[10.5px] leading-snug text-vt-muted">{item.description}</p>
                                      <div className="mt-1 truncate font-mono text-[9.5px] text-vt-muted/85">{item.code}</div>
                                    </div>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-vt-line bg-vt-surface2 px-5 py-3.5">
                    <span className="text-[11px] font-medium text-vt-muted">
                      {editingRoleId === 'role-admin'
                        ? 'Super Admin retains ALL_AUTHORITIES to prevent lockout.'
                        : 'Select at least 1 permission authority.'}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setRoleModalOpen(false)}
                        className="rounded-full border border-vt-line bg-vt-card px-4 py-2 text-xs font-bold text-vt-ink hover:bg-vt-surface2"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === 'save-role'}
                        onClick={() => {
                          const trimmedName = roleFormName.trim();
                          if (trimmedName.length < 2) {
                            setActionErr('Role name must be at least 2 characters.');
                            return;
                          }
                          if (roleFormAuths.length === 0) {
                            setActionErr('Select at least one permission authority.');
                            return;
                          }
                          void runSafe('save-role', async () => {
                            if (editingRoleId && onUpdateRole) {
                              await onUpdateRole(editingRoleId, {
                                name: trimmedName,
                                scope: roleFormScope,
                                description: roleFormDesc.trim(),
                                authorities: roleFormAuths,
                              });
                            } else if (onCreateRole) {
                              await onCreateRole({
                                name: trimmedName,
                                scope: roleFormScope,
                                description: roleFormDesc.trim(),
                                authorities: roleFormAuths,
                              });
                            }
                            setRoleModalOpen(false);
                          });
                        }}
                        className="rounded-full bg-vt-green px-5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-vt-green2 disabled:opacity-50"
                      >
                        {busyKey === 'save-role'
                          ? 'Saving...'
                          : editingRoleId
                            ? 'Save & Sync Permissions'
                            : 'Create Role'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* 7. White-Label Live Theme Customizer */}
      {section === 'WHITELABEL' && (() => {
        const BRAND_PRESETS = [
          { name: 'VandeTrack', primary: '#0e7a3d', accent: '#f2790d' },
          { name: 'Ocean Fleet', primary: '#0f5c8c', accent: '#e07a16' },
          { name: 'Royal Indigo', primary: '#3730a3', accent: '#ea580c' },
          { name: 'Slate Pro', primary: '#1e3a4c', accent: '#d97706' },
          { name: 'Crimson Ops', primary: '#9f1239', accent: '#0284c7' },
        ];
        const safePrimary = isValidHexColor(brandPrimary) ? brandPrimary : DEFAULT_BRAND_PRIMARY;
        const safeAccent = isValidHexColor(brandAccent) ? brandAccent : DEFAULT_BRAND_ACCENT;
        const primaryContrast = contrastRatioWithWhite(safePrimary);
        const accentContrast = contrastRatioWithWhite(safeAccent);
        const contrastBadge = (ratio: number) =>
          ratio >= 7
            ? { label: `AAA (${ratio}:1)`, cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' }
            : ratio >= 4.5
              ? { label: `AA (${ratio}:1)`, cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' }
              : ratio >= 3
                ? { label: `Large Only (${ratio}:1)`, cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' }
                : { label: `Low Contrast (${ratio}:1)`, cls: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300' };
        const pBadge = contrastBadge(primaryContrast);
        const aBadge = contrastBadge(accentContrast);
        const hexValid = isValidHexColor(brandPrimary) && isValidHexColor(brandAccent);

        return (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            {/* Left: Brand Form + Custom Swatch Pickers + Presets */}
            <div className="vt-card space-y-4 p-5">
              <div>
                <h3 className="font-display text-base font-bold text-vt-ink">White-Label Brand Customizer</h3>
                <p className="mt-0.5 text-xs text-vt-muted">
                  Default theme matches <b>vandetrack.com</b> (<code>#0e7a3d</code> + <code>#f2790d</code>). Updates all hex, RGB, dark-mode, and tint tokens live and persists to your tenant record.
                </p>
              </div>

              {/* Curated One-Click Palettes */}
              <div>
                <div className="mb-1.5 text-[10.5px] font-bold uppercase tracking-wider text-vt-muted">Quick Palettes</div>
                <div className="flex flex-wrap gap-1.5">
                  {BRAND_PRESETS.map((preset) => {
                    const selected =
                      safePrimary.toLowerCase() === preset.primary && safeAccent.toLowerCase() === preset.accent;
                    return (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => {
                          setBrandPrimary(preset.primary);
                          setBrandAccent(preset.accent);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                          selected
                            ? 'border-vt-green bg-vt-greenSoft text-vt-green'
                            : 'border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink'
                        }`}
                      >
                        <span className="flex -space-x-1">
                          <span className="h-3 w-3 rounded-full ring-1 ring-white dark:ring-slate-900" style={{ backgroundColor: preset.primary }} />
                          <span className="h-3 w-3 rounded-full ring-1 ring-white dark:ring-slate-900" style={{ backgroundColor: preset.accent }} />
                        </span>
                        <span>{preset.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">Brand Name *</span>
                  <input
                    aria-label="Brand Name"
                    placeholder="Brand Name"
                    value={brandName}
                    onChange={(e) => setBrandName(e.target.value)}
                    className="vt-pill-input w-full px-4 py-2 text-sm font-medium text-vt-ink"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">Custom Domain</span>
                  <input
                    aria-label="Custom Domain"
                    placeholder="track.yourdealer.com"
                    value={brandDomain}
                    onChange={(e) => setBrandDomain(e.target.value)}
                    className="vt-pill-input w-full px-4 py-2 text-sm font-medium text-vt-ink"
                  />
                </label>
              </div>

              {/* Clean Custom Color Swatch + Hex Input Controls */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-vt-line bg-vt-surface2 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">Primary Color</span>
                    <span className={`rounded-full px-2 py-0.5 text-[9.5px] font-extrabold ${pBadge.cls}`}>
                      {pBadge.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <label
                      className="relative h-10 w-12 shrink-0 cursor-pointer overflow-hidden rounded-xl border border-black/10 shadow-sm transition hover:scale-105"
                      style={{ backgroundColor: safePrimary }}
                      title="Pick primary color"
                    >
                      <input
                        type="color"
                        aria-label="Primary Color Picker"
                        value={safePrimary}
                        onChange={(e) => setBrandPrimary(e.target.value)}
                        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      />
                    </label>
                    <input
                      type="text"
                      aria-label="Primary Color Hex"
                      maxLength={7}
                      value={brandPrimary}
                      onChange={(e) => setBrandPrimary(e.target.value.trim())}
                      placeholder="#0e7a3d"
                      className={`w-full rounded-xl border bg-vt-card px-3 py-2 font-mono text-xs font-bold uppercase text-vt-ink focus:outline-none ${
                        isValidHexColor(brandPrimary)
                          ? 'border-vt-line focus:border-vt-green'
                          : 'border-red-400 focus:border-red-500'
                      }`}
                    />
                  </div>
                </div>

                <div className="rounded-2xl border border-vt-line bg-vt-surface2 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-vt-muted">Accent Color</span>
                    <span className={`rounded-full px-2 py-0.5 text-[9.5px] font-extrabold ${aBadge.cls}`}>
                      {aBadge.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <label
                      className="relative h-10 w-12 shrink-0 cursor-pointer overflow-hidden rounded-xl border border-black/10 shadow-sm transition hover:scale-105"
                      style={{ backgroundColor: safeAccent }}
                      title="Pick accent color"
                    >
                      <input
                        type="color"
                        aria-label="Accent Color Picker"
                        value={safeAccent}
                        onChange={(e) => setBrandAccent(e.target.value)}
                        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      />
                    </label>
                    <input
                      type="text"
                      aria-label="Accent Color Hex"
                      maxLength={7}
                      value={brandAccent}
                      onChange={(e) => setBrandAccent(e.target.value.trim())}
                      placeholder="#f2790d"
                      className={`w-full rounded-xl border bg-vt-card px-3 py-2 font-mono text-xs font-bold uppercase text-vt-ink focus:outline-none ${
                        isValidHexColor(brandAccent)
                          ? 'border-vt-line focus:border-vt-green'
                          : 'border-red-400 focus:border-red-500'
                      }`}
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={busyKey === 'theme-save'}
                  onClick={() => {
                    if (!brandName.trim()) {
                      setActionErr('Brand name cannot be empty.');
                      return;
                    }
                    if (!hexValid) {
                      setActionErr('Colors must be valid 6-digit hex codes (e.g. #0e7a3d).');
                      return;
                    }
                    void runSafe('theme-save', async () => {
                      await onApplyBrandPreview(brandName.trim(), safePrimary, safeAccent, brandDomain.trim());
                    });
                  }}
                  className="flex-1 rounded-full bg-vt-green py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-vt-green2 disabled:opacity-50"
                >
                  {busyKey === 'theme-save' ? 'Saving...' : 'Save & Apply Theme'}
                </button>
                <button
                  type="button"
                  disabled={busyKey === 'theme-reset'}
                  onClick={() => {
                    setBrandName('VandeTrack');
                    setBrandPrimary(DEFAULT_BRAND_PRIMARY);
                    setBrandAccent(DEFAULT_BRAND_ACCENT);
                    void runSafe('theme-reset', async () => {
                      await onApplyBrandPreview('VandeTrack', DEFAULT_BRAND_PRIMARY, DEFAULT_BRAND_ACCENT, brandDomain.trim());
                    });
                  }}
                  className="rounded-full border border-vt-line bg-vt-card px-4 py-2.5 text-xs font-bold text-vt-ink transition hover:bg-vt-surface2"
                >
                  Reset VandeTrack
                </button>
              </div>
            </div>

            {/* Right: Live Brand Preview Panel */}
            <div className="vt-card relative overflow-hidden p-5">
              <div
                className="pointer-events-none absolute inset-x-0 top-0 h-[3px]"
                style={{ background: `linear-gradient(90deg, ${safePrimary}, ${safeAccent})` }}
              />
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-vt-muted">Live UI Preview</span>
                <span className="rounded-full border border-vt-line bg-vt-surface2 px-2.5 py-0.5 text-[10px] font-semibold text-vt-muted">
                  {brandDomain || 'app.vandetrack.com'}
                </span>
              </div>

              <div className="overflow-hidden rounded-2xl border border-vt-line bg-vt-bg shadow-sm">
                {/* Mock Header */}
                <div className="flex items-center justify-between border-b border-vt-line bg-vt-card px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <span
                      className="flex h-6 w-6 items-center justify-center rounded-lg text-[10px] font-extrabold text-white"
                      style={{ backgroundColor: safePrimary }}
                    >
                      {(brandName || 'V').trim().charAt(0).toUpperCase()}
                    </span>
                    <span className="font-display text-xs font-bold text-vt-ink">{brandName || 'VandeTrack'}</span>
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[8.5px] font-extrabold"
                      style={{ backgroundColor: `${safePrimary}1f`, color: safePrimary }}
                    >
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: safePrimary }} />
                      LIVE
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className="rounded-full px-2 py-0.5 text-[9.5px] font-bold text-white"
                      style={{ backgroundColor: safeAccent }}
                    >
                      + Add
                    </span>
                  </div>
                </div>

                {/* Mock Hero Banner */}
                <div className="space-y-3 p-3.5">
                  <div
                    className="rounded-xl p-3 text-white shadow-sm"
                    style={{
                      background: `linear-gradient(135deg, ${safePrimary} 0%, ${darkenHex(safePrimary, 0.25)} 100%)`,
                    }}
                  >
                    <div className="text-[11px] font-bold">Fleet Control Tower</div>
                    <div className="text-[9.5px] opacity-85">Live AIS-140 &amp; GT06 telemetry portal</div>
                  </div>

                  {/* Mock Chips & Buttons */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className="rounded-full px-2.5 py-1 text-[10px] font-bold text-white"
                      style={{ backgroundColor: safePrimary }}
                    >
                      Moving 5
                    </span>
                    <span
                      className="rounded-full px-2.5 py-1 text-[10px] font-bold"
                      style={{ backgroundColor: `${safePrimary}1a`, color: safePrimary }}
                    >
                      Active Route
                    </span>
                    <span
                      className="rounded-full px-2.5 py-1 text-[10px] font-bold"
                      style={{ backgroundColor: `${safeAccent}1f`, color: darkenHex(safeAccent, 0.12) }}
                    >
                      AIS-140 Ready
                    </span>
                  </div>

                  {/* Mock Action Buttons */}
                  <div className="flex gap-2 pt-1">
                    <div
                      className="flex-1 rounded-full py-1.5 text-center text-[10.5px] font-bold text-white"
                      style={{ backgroundColor: safePrimary }}
                    >
                      Primary Button
                    </div>
                    <div
                      className="flex-1 rounded-full py-1.5 text-center text-[10.5px] font-bold text-white"
                      style={{ backgroundColor: safeAccent }}
                    >
                      Accent Action
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 8. Phase 3: India Compliance APIs, Outbound ERP Webhooks & Launch Preflight */}
      {section === 'ENTERPRISE' && (() => {
        const pfItems = preflight?.items || [];
        const filteredPfItems = pfItems.filter((it) => {
          if (pfFilter === 'REQUIRED') return it.required;
          if (pfFilter === 'OPTIONAL') return !it.required;
          if (pfFilter === 'MISSING') return !it.ready;
          if (pfFilter === 'READY') return it.ready;
          return true;
        });
        const corePct = preflight && preflight.requiredTotal > 0
          ? Math.round((preflight.requiredReady / preflight.requiredTotal) * 100)
          : 0;
        const optPct = preflight && preflight.optionalTotal > 0
          ? Math.round((preflight.optionalReady / preflight.optionalTotal) * 100)
          : 0;

        return (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-4">
              {/* VAHAN (RC) & SARATHI (DL) */}
              <div className="vt-card space-y-3.5 p-4 sm:p-5">
                <div>
                  <h3 className="font-display text-sm font-bold text-vt-ink">VAHAN (RC) &amp; SARATHI (DL) Lookup</h3>
                  <p className="mt-0.5 text-[11px] text-vt-muted">
                    Queries your configured Parivahan / authorized API provider directly. Shows honest status when keys are missing.
                  </p>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!isValidIndianReg(vahanReg)) {
                      setVahanResult({ mode: 'ERROR', text: 'Enter a valid Indian vehicle registration number (e.g. RJ14 VT 1001).' });
                      return;
                    }
                    setVahanBusy(true);
                    setVahanResult(null);
                    try {
                      const r = await apiFetch<{ mode: string; note?: string; data?: unknown }>('/api/compliance/vahan-rc', {
                        method: 'POST',
                        body: JSON.stringify({ regNumber: vahanReg.trim().toUpperCase() }),
                      });
                      setVahanResult({ mode: r.mode, text: r.note || 'RC verification succeeded.', data: r.data });
                    } catch (err) {
                      setVahanResult({ mode: 'ERROR', text: err instanceof Error ? err.message : 'VAHAN lookup failed' });
                    } finally {
                      setVahanBusy(false);
                    }
                  }}
                  className="space-y-1.5"
                >
                  <span className="block text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                    VAHAN Registration Number (RC) *
                  </span>
                  <div className="flex gap-2">
                    <input
                      id="vt-vahan-reg"
                      list="vt-ent-vehicle-list"
                      aria-label="Vehicle Registration Number"
                      required
                      value={vahanReg}
                      onChange={(e) => setVahanReg(e.target.value.toUpperCase())}
                      placeholder="e.g. RJ14 VT 1001"
                      className="flex-1 rounded-xl border border-vt-line bg-vt-surface2 px-3.5 py-2 font-mono text-xs font-bold uppercase text-vt-ink focus:border-vt-green focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={vahanBusy}
                      className="rounded-full bg-vt-green px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-vt-green2 disabled:opacity-60"
                    >
                      {vahanBusy ? 'Checking...' : 'Check RC'}
                    </button>
                  </div>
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
                    if (!isValidIndianDl(sarathiDl)) {
                      setSarathiResult({ mode: 'ERROR', text: 'Enter a valid Indian RTO Driving License (e.g. RJ14-2019-0041231).' });
                      return;
                    }
                    setSarathiBusy(true);
                    setSarathiResult(null);
                    try {
                      const r = await apiFetch<{ mode: string; note?: string; data?: unknown }>('/api/compliance/sarathi-dl', {
                        method: 'POST',
                        body: JSON.stringify({ dlNumber: sarathiDl.trim().toUpperCase(), dob: sarathiDob || undefined }),
                      });
                      setSarathiResult({ mode: r.mode, text: r.note || 'DL verification succeeded.', data: r.data });
                    } catch (err) {
                      setSarathiResult({ mode: 'ERROR', text: err instanceof Error ? err.message : 'SARATHI lookup failed' });
                    } finally {
                      setSarathiBusy(false);
                    }
                  }}
                  className="grid grid-cols-1 gap-2 border-t border-vt-line pt-3.5 sm:grid-cols-[1fr_140px_auto] sm:items-end"
                >
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">
                      SARATHI Driving License # *
                    </span>
                    <input
                      id="vt-sarathi-dl"
                      aria-label="Driving License Number"
                      required
                      value={sarathiDl}
                      onChange={(e) => setSarathiDl(e.target.value.toUpperCase())}
                      placeholder="e.g. RJ14-2019-0041231"
                      className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 font-mono text-xs font-semibold uppercase text-vt-ink focus:border-vt-green focus:outline-none"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-vt-muted">Driver DOB (Opt)</span>
                    <input
                      id="vt-sarathi-dob"
                      aria-label="Driver Date of Birth (optional)"
                      type="date"
                      value={sarathiDob}
                      onChange={(e) => setSarathiDob(e.target.value)}
                      className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-2.5 py-2 text-xs text-vt-ink focus:border-vt-green focus:outline-none"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={sarathiBusy}
                    className="rounded-full bg-vt-orange px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-vt-orange2 disabled:opacity-60"
                  >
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

                <datalist id="vt-ent-vehicle-list">
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.regNumber}>
                      {v.alias}
                    </option>
                  ))}
                </datalist>
              </div>

              {/* Outbound ERP Webhooks */}
              <div className="vt-card space-y-3 p-4 sm:p-5">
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
                  className="space-y-2.5"
                >
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[150px_1fr]">
                    <label className="block space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-vt-muted">Webhook Name *</span>
                      <input
                        id="vt-wh-name"
                        aria-label="Webhook Name"
                        required
                        placeholder="ERP Sync"
                        value={whName}
                        onChange={(e) => setWhName(e.target.value)}
                        className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3 py-1.5 text-xs font-semibold text-vt-ink focus:border-vt-green focus:outline-none"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-vt-muted">Target HTTPS URL *</span>
                      <input
                        id="vt-wh-url"
                        aria-label="Webhook URL"
                        required
                        type="url"
                        placeholder="https://erp.company.com/webhooks/gps"
                        value={whUrl}
                        onChange={(e) => setWhUrl(e.target.value)}
                        className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3 py-1.5 text-xs text-vt-ink focus:border-vt-green focus:outline-none"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="block flex-1 space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-vt-muted">
                        HMAC Signing Secret (Optional · min 8 chars)
                      </span>
                      <input
                        id="vt-wh-secret"
                        aria-label="Optional HMAC Secret"
                        minLength={8}
                        placeholder="Auto-generated if left blank"
                        value={whSecret}
                        onChange={(e) => setWhSecret(e.target.value)}
                        className="w-full rounded-xl border border-vt-line bg-vt-surface2 px-3 py-1.5 font-mono text-xs text-vt-ink focus:border-vt-green focus:outline-none"
                      />
                    </label>
                    <button type="submit" className="rounded-full bg-vt-green px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-vt-green2">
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
                              className="inline-flex items-center gap-1 rounded-full bg-vt-orangeSoft px-2.5 py-1 text-[10px] font-bold text-[#b45309] hover:opacity-90 disabled:opacity-60 dark:text-amber-300"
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
            <div className="vt-card space-y-3 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-vt-ink">Production Launch Preflight</h3>
                  <p className="text-[11px] text-vt-muted">Secret-safe live check of env vars, database RLS, routing &amp; integrations.</p>
                </div>
                <div className="flex items-center gap-1.5">
                  {preflight && (
                    <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${preflight.productionReady ? 'bg-vt-greenSoft text-vt-green' : 'bg-vt-orangeSoft text-[#b45309] dark:text-amber-300'}`}>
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

              {/* Visual Readiness Progress Bars */}
              {preflight && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl border border-vt-line bg-vt-surface2 p-2.5">
                    <div className="flex items-center justify-between text-[10.5px] font-bold">
                      <span className="text-vt-muted">Required Go-Live Checks</span>
                      <span className="font-display tabular-nums text-vt-ink">{corePct}%</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                      <div className="h-full rounded-full bg-vt-green transition-all" style={{ width: `${corePct}%` }} />
                    </div>
                  </div>
                  <div className="rounded-xl border border-vt-line bg-vt-surface2 p-2.5">
                    <div className="flex items-center justify-between text-[10.5px] font-bold">
                      <span className="text-vt-muted">Optional Integrations</span>
                      <span className="font-display tabular-nums text-vt-ink">{optPct}%</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                      <div className="h-full rounded-full bg-vt-orange transition-all" style={{ width: `${optPct}%` }} />
                    </div>
                  </div>
                </div>
              )}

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
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${preflight.postgresRls.enabled && !preflight.postgresRls.error ? 'bg-vt-greenSoft text-vt-green' : 'bg-vt-orangeSoft text-[#b45309] dark:text-amber-300'}`}>
                    {preflight.postgresRls.enabled && !preflight.postgresRls.error ? 'ACTIVE' : 'DEV STORE'}
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1">
                  {(['ALL', 'REQUIRED', 'OPTIONAL', 'MISSING', 'READY'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setPfFilter(f)}
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold transition ${
                        pfFilter === f
                          ? 'bg-vt-green text-white'
                          : 'border border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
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
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10.5px] font-bold transition ${
                      copiedEnv
                        ? 'border-vt-green bg-vt-greenSoft text-vt-green'
                        : 'border-vt-line bg-vt-surface2 text-vt-ink hover:border-vt-green'
                    }`}
                  >
                    <Copy className="h-3 w-3" /> {copiedEnv ? 'Copied .env Keys!' : 'Copy Missing .env'}
                  </button>
                )}
              </div>

              <div className="max-h-[430px] space-y-1.5 overflow-y-auto pr-0.5">
                {pfLoading && !preflight ? (
                  <p className="py-6 text-center text-xs text-vt-muted">Running launch preflight checks...</p>
                ) : filteredPfItems.length === 0 ? (
                  <p className="py-6 text-center text-xs text-vt-muted">No preflight items match this filter.</p>
                ) : (
                  filteredPfItems.map((it) => (
                    <div key={it.key} className="flex items-start justify-between gap-2 rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 text-xs">
                      <div className="flex min-w-0 items-start gap-2">
                        {it.ready ? (
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-vt-green" />
                        ) : (
                          <XCircle className={`mt-0.5 h-4 w-4 shrink-0 ${it.required ? 'text-red-600' : 'text-vt-muted'}`} />
                        )}
                        <div className="min-w-0">
                          <div className="font-semibold text-vt-ink">{it.label}</div>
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
        );
      })()}
    </div>
  );
}
