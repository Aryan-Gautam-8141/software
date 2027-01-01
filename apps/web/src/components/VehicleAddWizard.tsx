'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Eye,
  EyeOff,
  Gauge,
  Lock,
  MapPin,
  Radio,
  RefreshCw,
  ShieldCheck,
  Signal,
  Trash2,
  Truck,
} from 'lucide-react';
import type { RoleDefinition, SafeUserRecord, Tenant, UnregisteredDevice, Vehicle } from '@/lib/types';
import { apiFetch } from '@/lib/api';
import {
  isValidEmail,
  isValidIndianPhone,
  isValidIndianReg,
  isValidRtoCode,
  isValidSimNumber,
  sanitizeDigitsInput,
  sanitizePhoneInput,
} from '@/lib/validation';

const WIZARD_TABS = [
  { key: 'TRANSPORTER', label: 'Add Transporter' },
  { key: 'DEVICE', label: 'Add Device' },
  { key: 'VEHICLE', label: 'Add Vehicle' },
] as const;

type WizardTabKey = (typeof WIZARD_TABS)[number]['key'];

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const VTS_REGEX = /^[A-Z0-9\-_/.]{3,32}$/;
const ICCID_REGEX = /^[A-Z0-9]{18,22}$/;
const APN_REGEX = /^[a-zA-Z0-9.-]{2,40}$/;
const CHASSIS_ENGINE_REGEX = /^[A-Z0-9\-/]{3,40}$/;

const PLAN_TERM_DAYS: Record<'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY', number> = {
  MONTHLY: 30,
  QUARTERLY: 90,
  HALF_YEARLY: 182,
  YEARLY: 365,
};

function isValidCalendarDateStr(ymd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function suggestRtoFromReg(reg: string): string {
  const compact = reg.trim().toUpperCase().replace(/[\s-]/g, '');
  if (/^\d{2}BH/.test(compact)) return '';
  const m = compact.match(/^([A-Z]{2}\d{2})/);
  return m ? `${m[1].slice(0, 2)}-${m[1].slice(2)}` : '';
}

const DEFAULT_DEVICE_MODELS: Record<'AIS140' | 'GT06' | 'TELTONIKA' | 'TK103', string> = {
  AIS140: 'VandeTrack VT-140 (AIS-140)',
  GT06: 'Concox GT06N',
  TELTONIKA: 'Teltonika FMB120',
  TK103: 'Coban TK103',
};

function protocolPort(p: string): string {
  return p === 'AIS140' ? '5170' : p === 'GT06' ? '5023' : p === 'TELTONIKA' ? '8501' : p === 'TK103' ? '8787' : '—';
}

const KNOWN_DEFAULT_MODELS = new Set<string>(Object.values(DEFAULT_DEVICE_MODELS));

const DEVICE_MODEL_PRESETS = [
  'VandeTrack VT-140 (AIS-140)',
  'VandeTrack VT-140 Pro (NavIC)',
  'Atlanta E-101 (AIS-140)',
  'Concox GT06N',
  'Concox WeTrack2',
  'Concox AT4',
  'Teltonika FMB120',
  'Coban TK103',
];

function isLuhnValidImei(imei: string): boolean {
  if (!/^\d{15}$/.test(imei) || /^0{15}$/.test(imei)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i += 1) {
    let digit = Number(imei[i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

interface StockDevice {
  id: string;
  tenantId: string;
  imei: string;
  protocol: 'AIS140' | 'GT06' | 'TELTONIKA' | 'TK103';
  deviceModel: string;
  vtsNumber?: string;
  iccid?: string;
  simNumber: string;
  simProvider: 'Airtel IoT' | 'Jio' | 'Vi' | 'BSNL';
  simApn: string;
  secondarySimNumber?: string;
  secondarySimProvider?: 'Airtel IoT' | 'Jio' | 'Vi' | 'BSNL';
  secondarySimApn?: string;
  isAis140: boolean;
  hasNavic: boolean;
  sosCount: number;
  status: 'STOCK' | 'ASSIGNED';
}

interface CarriedTransporter {
  id: string;
  name: string;
  type: string;
  status?: string;
  loginEmail?: string;
  contactName?: string;
  phone?: string;
  city?: string;
  state?: string;
  subscriptionDueDate?: string;
}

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

const APN_BY_PROVIDER: Record<string, string> = {
  'Airtel IoT': 'airteliot.com',
  Jio: 'jionet',
  Vi: 'www',
  BSNL: 'bsnlnet',
};

function WizardSelect({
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

interface VehicleAddWizardProps {
  tenants: Tenant[];
  unregisteredDevices?: UnregisteredDevice[];
  canCreateTenant?: boolean;
  onVehicleCreated: (v: Vehicle) => void;
  onTenantCreated?: (created: { tenant: Tenant; user?: SafeUserRecord; roles?: RoleDefinition[] }) => void;
  onDeviceRegistered?: (imei: string) => void;
  onClose: () => void;
  showToast?: (msg: string) => void;
}

export default function VehicleAddWizard({
  tenants,
  unregisteredDevices = [],
  canCreateTenant = true,
  onVehicleCreated,
  onTenantCreated,
  onDeviceRegistered,
  onClose,
  showToast,
}: VehicleAddWizardProps) {
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const [activeTab, setActiveTab] = useState<WizardTabKey>('TRANSPORTER');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successNote, setSuccessNote] = useState('');

  // Local newly created tenants merged immediately so dropdowns never lag parent re-render
  const [localTenants, setLocalTenants] = useState<Tenant[]>([]);
  const allTenants = useMemo(() => {
    const map = new Map<string, Tenant>();
    for (const t of tenants) map.set(t.id, t);
    for (const lt of localTenants) map.set(lt.id, lt);
    return Array.from(map.values());
  }, [tenants, localTenants]);

  // Step 1: Add Transporter — ALWAYS opens on "+ Create New Transporter" by default for authorized callers!
  const [transporterMode, setTransporterMode] = useState<'NEW' | 'EXISTING'>(canCreateTenant ? 'NEW' : 'EXISTING');
  const [selectedTenantId, setSelectedTenantId] = useState(tenants[0]?.id || '');
  const [carriedTransporter, setCarriedTransporter] = useState<CarriedTransporter | null>(null);
  const [carriedDevice, setCarriedDevice] = useState<StockDevice | null>(null);
  const [showPwd, setShowPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);

  const initialTransporter = {
    username: '',
    password: '',
    confirmPassword: '',
    companyName: '',
    parentId: tenants[0]?.id || '',
    gstin: '',
    type: 'CLIENT' as 'CLIENT' | 'DEALER' | 'SUB_DEALER' | 'RESELLER' | 'PERSONAL',
    timezone: 'Asia/Kolkata',
    inactiveTimeHours: '12',
    defaultLanguage: 'en' as 'en' | 'hi' | 'ta',
    contactName: '',
    email: '',
    phone: '',
    address: '',
    city: '',
    state: '',
    subscriptionStartDate: dateKeyIst(0),
    subscriptionDueDate: dateKeyIst(365),
    subscriptionExtendDate: dateKeyIst(365),
    subscriptionExpiryCount: '10',
    nearestPoiRadiusKm: '',
    minAddressDistanceKm: '',
    dataRestrictionDays: '',
    active: true,
    overwriteSubscriptionForAll: false,
    inactiveAfterExpiry: false,
  };
  const [tr, setTr] = useState(initialTransporter);

  // Saved Device Stock (fetched live so Tab 2 & Tab 3 work both independently and sequentially!)
  const [stockDevices, setStockDevices] = useState<StockDevice[]>([]);
  const [stockLoading, setStockLoading] = useState(true);
  const [stockLoadError, setStockLoadError] = useState('');
  const [showStockList, setShowStockList] = useState(false);
  const [deletingDeviceId, setDeletingDeviceId] = useState('');
  const [selectedStockDeviceId, setSelectedStockDeviceId] = useState('');
  const [vehicleDeviceMode, setVehicleDeviceMode] = useState<'STOCK' | 'INLINE'>('INLINE');

  const fetchStockDevices = useCallback(async () => {
    setStockLoading(true);
    setStockLoadError('');
    try {
      const res = await apiFetch<{ devices: StockDevice[] }>('/api/devices?status=STOCK');
      const list = res.devices || [];
      setStockDevices(list);
      setSelectedStockDeviceId((prev) => {
        if (prev && list.some((d) => d.id === prev)) return prev;
        return list[0]?.id || '';
      });
      if (list.length > 0) {
        setVehicleDeviceMode((prev) => (prev === 'INLINE' && !selectedStockDeviceId ? 'STOCK' : prev));
      }
    } catch (err) {
      setStockLoadError(err instanceof Error ? err.message : 'Unable to load device stock.');
    } finally {
      setStockLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void fetchStockDevices();
  }, [fetchStockDevices]);

  // Scroll form container cleanly to top whenever switching tabs
  const switchTab = (next: WizardTabKey, clearNotice = true) => {
    setActiveTab(next);
    setError('');
    if (clearNotice) setSuccessNote('');
    requestAnimationFrame(() => bodyScrollRef.current?.scrollTo({ top: 0 }));
  };

  // Step 2: Add Device (AIS-140 / GT06 strictly)
  const initialDevice = {
    imei: '',
    protocol: 'AIS140' as 'AIS140' | 'GT06' | 'TELTONIKA' | 'TK103',
    deviceModel: 'VandeTrack VT-140 (AIS-140)',
    vtsNumber: '',
    iccid: '',
    simNumber: '',
    simProvider: 'Airtel IoT' as 'Airtel IoT' | 'Jio' | 'Vi' | 'BSNL',
    simApn: 'airteliot.com',
    secondarySimNumber: '',
    secondarySimProvider: 'Jio' as 'Airtel IoT' | 'Jio' | 'Vi' | 'BSNL',
    secondarySimApn: 'jionet',
    isAis140: true,
    hasNavic: true,
    sosCount: '2',
  };
  const [dev, setDev] = useState(initialDevice);

  // Step 3: Add Vehicle (supports auto-filled Transporter + Device from Save & Next OR standalone entry)
  const initialVehicle = {
    regNumber: '',
    alias: '',
    category: 'TRUCK',
    groupName: 'General',
    driverName: '',
    driverPhone: '',
    odometerKm: '',
    fuelCapacity: '',
    overspeedLimit: '80',
    chassisNumber: '',
    engineNumber: '',
    rtoCode: '',
    planTerm: 'YEARLY' as 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY',
    planExpiry: dateKeyIst(365),
  };
  const [veh, setVeh] = useState(initialVehicle);
  const [rtoTouched, setRtoTouched] = useState(false);
  const [inlineDev, setInlineDev] = useState({
    imei: '',
    protocol: 'AIS140' as 'AIS140' | 'GT06' | 'TELTONIKA' | 'TK103',
    simNumber: '',
    simProvider: 'Airtel IoT' as 'Airtel IoT' | 'Jio' | 'Vi' | 'BSNL',
    simApn: 'airteliot.com',
    secondarySimNumber: '',
    secondarySimProvider: 'Jio' as 'Airtel IoT' | 'Jio' | 'Vi' | 'BSNL',
    secondarySimApn: 'jionet',
    isAis140: true,
    hasNavic: true,
  });

  const tabIndex = WIZARD_TABS.findIndex((t) => t.key === activeTab);
  const effectiveTenantId = selectedTenantId || allTenants[0]?.id || '';
  const effectiveTenant = useMemo(
    () => allTenants.find((t) => t.id === effectiveTenantId) || null,
    [allTenants, effectiveTenantId]
  );

  // Device live hints & stock collision checks
  const devImeiTrim = dev.imei.trim();
  const devSimTrim = dev.simNumber.trim();
  const devSecSimTrim = dev.secondarySimNumber.trim();
  const devImeiInStock = useMemo(
    () => devImeiTrim.length === 15 && stockDevices.some((d) => d.imei === devImeiTrim),
    [devImeiTrim, stockDevices]
  );
  const devSimInStock = useMemo(
    () =>
      devSimTrim.length >= 10 &&
      stockDevices.some(
        (d) =>
          d.simNumber.replace(/\D/g, '') === devSimTrim ||
          (d.secondarySimNumber ? d.secondarySimNumber.replace(/\D/g, '') === devSimTrim : false)
      ),
    [devSimTrim, stockDevices]
  );
  const devSecSimMatchesPrimary = devSecSimTrim.length > 0 && devSecSimTrim === devSimTrim;
  const devSecSimInStock = useMemo(
    () =>
      devSecSimTrim.length >= 10 &&
      stockDevices.some(
        (d) =>
          d.simNumber.replace(/\D/g, '') === devSecSimTrim ||
          (d.secondarySimNumber ? d.secondarySimNumber.replace(/\D/g, '') === devSecSimTrim : false)
      ),
    [devSecSimTrim, stockDevices]
  );
  const devImeiLuhnOk = devImeiTrim.length === 15 && isLuhnValidImei(devImeiTrim);

  // Inline Vehicle hardware hints (mirrors Add Device validation)
  const inlineImeiTrim = inlineDev.imei.trim();
  const inlineSimTrim = inlineDev.simNumber.trim();
  const inlineSecSimTrim = inlineDev.secondarySimNumber.trim();
  const inlineImeiInStock = useMemo(
    () => inlineImeiTrim.length === 15 && stockDevices.some((d) => d.imei === inlineImeiTrim),
    [inlineImeiTrim, stockDevices]
  );
  const inlineImeiLuhnOk = inlineImeiTrim.length === 15 && isLuhnValidImei(inlineImeiTrim);
  const inlineSimInStock = useMemo(
    () =>
      inlineSimTrim.length >= 10 &&
      stockDevices.some(
        (d) =>
          d.simNumber.replace(/\D/g, '') === inlineSimTrim ||
          (d.secondarySimNumber ? d.secondarySimNumber.replace(/\D/g, '') === inlineSimTrim : false)
      ),
    [inlineSimTrim, stockDevices]
  );
  const inlineSecSimMatchesPrimary = inlineSecSimTrim.length > 0 && inlineSecSimTrim === inlineSimTrim;
  const inlineSecSimInStock = useMemo(
    () =>
      inlineSecSimTrim.length >= 10 &&
      stockDevices.some(
        (d) =>
          d.simNumber.replace(/\D/g, '') === inlineSecSimTrim ||
          (d.secondarySimNumber ? d.secondarySimNumber.replace(/\D/g, '') === inlineSecSimTrim : false)
      ),
    [inlineSecSimTrim, stockDevices]
  );
  const todayIstStr = dateKeyIst(0);
  const vehRegTrim = veh.regNumber.trim();
  const vehRegValid = vehRegTrim.length > 0 && isValidIndianReg(vehRegTrim);
  const vehPlanInPast = Boolean(veh.planExpiry && isValidCalendarDateStr(veh.planExpiry) && veh.planExpiry < todayIstStr);
  const selectedTenantStockCount = useMemo(
    () => stockDevices.filter((d) => d.tenantId === effectiveTenantId).length,
    [stockDevices, effectiveTenantId]
  );
  const tenantNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of allTenants) map.set(t.id, t.name);
    return map;
  }, [allTenants]);

  // Live preview of resulting transporter login ID
  const computedLoginId = useMemo(() => {
    if (tr.email.trim()) return tr.email.trim().toLowerCase();
    const u = tr.username.trim().toLowerCase();
    if (!u) return '';
    return u.includes('@') ? u : `${u}@vandetrack.local`;
  }, [tr.email, tr.username]);

  const pwdMismatch = tr.confirmPassword.length > 0 && tr.password !== tr.confirmPassword;
  const pwdMatched = tr.password.length >= 8 && tr.confirmPassword === tr.password;

  const applyTransporterAutofillToVehicle = (tInfo: CarriedTransporter) => {
    setSelectedTenantId(tInfo.id);
    setVeh((prev) => ({
      ...prev,
      groupName: tInfo.name || prev.groupName,
      driverName: tInfo.contactName || prev.driverName,
      driverPhone: tInfo.phone ? sanitizePhoneInput(tInfo.phone) : prev.driverPhone,
      planExpiry:
        tInfo.subscriptionDueDate && /^\d{4}-\d{2}-\d{2}$/.test(tInfo.subscriptionDueDate)
          ? tInfo.subscriptionDueDate
          : prev.planExpiry,
    }));
  };

  const applyDeviceAutofillToVehicle = (deviceObj: StockDevice) => {
    setCarriedDevice(deviceObj);
    setSelectedStockDeviceId(deviceObj.id);
    setVehicleDeviceMode('STOCK');
    const secProv = deviceObj.secondarySimProvider || (deviceObj.simProvider === 'Jio' ? 'Airtel IoT' : 'Jio');
    setInlineDev({
      imei: deviceObj.imei,
      protocol: deviceObj.protocol,
      simNumber: deviceObj.simNumber,
      simProvider: deviceObj.simProvider,
      simApn: deviceObj.simApn || APN_BY_PROVIDER[deviceObj.simProvider] || 'airteliot.com',
      secondarySimNumber: deviceObj.secondarySimNumber || '',
      secondarySimProvider: secProv,
      secondarySimApn: deviceObj.secondarySimApn || APN_BY_PROVIDER[secProv] || 'jionet',
      isAis140: deviceObj.isAis140,
      hasNavic: deviceObj.hasNavic,
    });
  };

  const handleResetCurrentTab = () => {
    setError('');
    setSuccessNote('');
    if (activeTab === 'TRANSPORTER') setTr(initialTransporter);
    if (activeTab === 'DEVICE') setDev(initialDevice);
    if (activeTab === 'VEHICLE') {
      setVeh(initialVehicle);
      setRtoTouched(false);
      setCarriedDevice(null);
      setInlineDev({
        imei: '',
        protocol: 'AIS140',
        simNumber: '',
        simProvider: 'Airtel IoT',
        simApn: 'airteliot.com',
        secondarySimNumber: '',
        secondarySimProvider: 'Jio',
        secondarySimApn: 'jionet',
        isAis140: true,
        hasNavic: true,
      });
    }
    bodyScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Independent Save / Save & Next for Tab 1: Add Transporter
  const handleSaveTransporter = async (advanceNext: boolean) => {
    setError('');
    setSuccessNote('');

    if (transporterMode === 'EXISTING') {
      if (!effectiveTenantId) {
        setError('Please select an existing transporter or create a new one.');
        return;
      }
      const existing = allTenants.find((t) => t.id === effectiveTenantId);
      if (advanceNext && existing) {
        const snapshot: CarriedTransporter = {
          id: existing.id,
          name: existing.name,
          type: existing.type,
          status: existing.status,
          loginEmail: existing.email,
          phone: existing.phone,
          city: existing.city,
          state: existing.state,
          subscriptionDueDate: existing.subscriptionDueDate,
        };
        setCarriedTransporter(snapshot);
        applyTransporterAutofillToVehicle(snapshot);
        switchTab('DEVICE', false);
        setSuccessNote(`Transporter "${existing.name}" auto-filled for Add Device & Add Vehicle.`);
      } else {
        setSuccessNote(`Selected transporter: ${existing?.name || 'Existing Account'}`);
      }
      return;
    }

    if (!canCreateTenant) {
      setError('Your role does not have permission to create new transporter accounts.');
      return;
    }

    const uname = tr.username.trim();
    if (!/^[A-Za-z0-9_\-*@]{3,60}$/.test(uname) || !/[A-Za-z0-9]/.test(uname)) {
      setError('Username must be 3–60 chars using [A-z, 0-9, _, -, *, @] with at least one letter or digit.');
      return;
    }
    if (tr.password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (tr.password !== tr.confirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }
    if (tr.companyName.trim().length < 2) {
      setError('Company Name must be at least 2 characters.');
      return;
    }
    const cleanGstin = tr.gstin.trim().toUpperCase();
    if (cleanGstin && !GSTIN_REGEX.test(cleanGstin)) {
      setError('GSTIN must be a valid 15-character Indian GST number (e.g. 08AABCV1234K1Z5).');
      return;
    }
    if (tr.email.trim() && !isValidEmail(tr.email)) {
      setError('Enter a valid Email address.');
      return;
    }
    if (tr.phone.trim() && !isValidIndianPhone(tr.phone)) {
      setError('Phone must be a valid 10-digit Indian mobile number (starting with 6–9).');
      return;
    }
    if (tr.subscriptionDueDate < tr.subscriptionStartDate) {
      setError('Subscription Due Date cannot be earlier than Start Date.');
      return;
    }
    if (tr.subscriptionExtendDate && tr.subscriptionExtendDate < tr.subscriptionDueDate) {
      setError('Subscription Extend Date cannot be earlier than Due Date.');
      return;
    }

    let nearestPoiRadiusM = 500;
    if (tr.nearestPoiRadiusKm.trim() !== '') {
      const km = Number(tr.nearestPoiRadiusKm);
      if (!Number.isFinite(km) || km < 0.05 || km > 100) {
        setError('Max Radius For Nearest POI must be between 0.05 and 100 km.');
        return;
      }
      nearestPoiRadiusM = Math.round(km * 1000);
    }

    let minAddressDistanceM = 50;
    if (tr.minAddressDistanceKm.trim() !== '') {
      const km = Number(tr.minAddressDistanceKm);
      if (!Number.isFinite(km) || km < 0.01 || km > 100) {
        setError('Min Distance For Address must be between 0.01 and 100 km.');
        return;
      }
      minAddressDistanceM = Math.round(km * 1000);
    }

    let dataRestrictionDays = 180;
    if (tr.dataRestrictionDays.trim() !== '') {
      const days = Math.round(Number(tr.dataRestrictionDays));
      if (!Number.isFinite(days) || days < 1 || days > 3650) {
        setError('Data Restriction must be between 1 and 3,650 days.');
        return;
      }
      dataRestrictionDays = days;
    }

    let subscriptionExpiryCount = 10;
    if (tr.subscriptionExpiryCount.trim() !== '') {
      const cnt = Math.round(Number(tr.subscriptionExpiryCount));
      if (!Number.isFinite(cnt) || cnt < 0 || cnt > 365) {
        setError('Subscription Expiry Count must be between 0 and 365 days.');
        return;
      }
      subscriptionExpiryCount = cnt;
    }

    const contactNameSnap = tr.contactName.trim();
    const phoneSnap = tr.phone.trim();
    const citySnap = tr.city.trim();
    const stateSnap = tr.state.trim();
    const dueDateSnap = tr.subscriptionDueDate;

    setSaving(true);
    try {
      const res = await apiFetch<{ tenant: Tenant; user?: SafeUserRecord; roles?: RoleDefinition[] }>('/api/tenants', {
        method: 'POST',
        body: JSON.stringify({
          username: uname,
          password: tr.password,
          companyName: tr.companyName.trim(),
          parentId: tr.parentId || undefined,
          gstin: cleanGstin || undefined,
          type: tr.type,
          timezone: tr.timezone,
          inactiveTimeHours: Number(tr.inactiveTimeHours || 12),
          defaultLanguage: tr.defaultLanguage,
          contactName: contactNameSnap || undefined,
          email: tr.email.trim() || undefined,
          phone: phoneSnap || undefined,
          address: tr.address.trim() || undefined,
          city: citySnap || undefined,
          state: stateSnap || undefined,
          subscriptionStartDate: tr.subscriptionStartDate,
          subscriptionDueDate: dueDateSnap,
          subscriptionExtendDate: tr.subscriptionExtendDate || undefined,
          subscriptionExpiryCount,
          nearestPoiRadiusM,
          minAddressDistanceM,
          dataRestrictionDays,
          active: tr.active,
          overwriteSubscriptionForAll: tr.overwriteSubscriptionForAll,
          inactiveAfterExpiry: tr.inactiveAfterExpiry,
        }),
      });
      setLocalTenants((prev) => [...prev.filter((t) => t.id !== res.tenant.id), res.tenant]);
      onTenantCreated?.({ tenant: res.tenant, user: res.user, roles: res.roles });
      setTr(initialTransporter);
      const loginDisplay = res.user?.email || res.tenant.email;
      showToast?.(`Transporter "${res.tenant.name}" created (Login: ${loginDisplay})`);

      if (advanceNext) {
        const snapshot: CarriedTransporter = {
          id: res.tenant.id,
          name: res.tenant.name,
          type: res.tenant.type,
          status: res.tenant.status,
          loginEmail: loginDisplay,
          contactName: contactNameSnap || undefined,
          phone: phoneSnap || res.tenant.phone || undefined,
          city: citySnap || res.tenant.city || undefined,
          state: stateSnap || res.tenant.state || undefined,
          subscriptionDueDate: dueDateSnap || res.tenant.subscriptionDueDate || undefined,
        };
        setCarriedTransporter(snapshot);
        applyTransporterAutofillToVehicle(snapshot);
        switchTab('DEVICE', false);
        setSuccessNote(
          `Transporter "${res.tenant.name}" saved (Login: ${loginDisplay}) & auto-filled into Add Device and Add Vehicle.`
        );
      } else {
        setSuccessNote(
          `Transporter "${res.tenant.name}" saved independently (Login: ${loginDisplay}) — add another or switch tabs anytime.`
        );
        bodyScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save transporter.');
    } finally {
      setSaving(false);
    }
  };

  // Independent Save / Save & Next for Tab 2: Add Device (persists real device stock via POST /api/devices)
  const handleSaveDevice = async (advanceNext: boolean) => {
    setError('');
    setSuccessNote('');

    if (effectiveTenant?.status === 'SUSPENDED') {
      setError(`Cannot assign hardware to suspended account "${effectiveTenant.name}". Select an active transporter first.`);
      return;
    }
    const cleanImei = dev.imei.trim();
    if (!/^\d{15}$/.test(cleanImei)) {
      setError('Enter a valid 15-digit numeric IMEI.');
      return;
    }
    if (/^0{15}$/.test(cleanImei)) {
      setError('IMEI cannot be all zeros.');
      return;
    }
    if (!isValidSimNumber(dev.simNumber)) {
      setError('Enter a valid M2M SIM Number (10–22 digits only, no letters).');
      return;
    }
    const cleanApn = dev.simApn.trim();
    if (cleanApn && !APN_REGEX.test(cleanApn)) {
      setError('SIM APN must be 2–40 valid hostname characters (letters, digits, dot, hyphen — no spaces).');
      return;
    }
    const cleanSecSim = dev.secondarySimNumber.trim();
    const cleanSecApn = dev.secondarySimApn.trim();
    if (cleanSecSim) {
      if (!isValidSimNumber(cleanSecSim)) {
        setError('Secondary SIM Number must be 10–22 digits only (no letters).');
        return;
      }
      if (cleanSecSim.replace(/\D/g, '') === dev.simNumber.trim().replace(/\D/g, '')) {
        setError('Secondary SIM Number must be different from Primary M2M SIM Number.');
        return;
      }
      if (cleanSecApn && !APN_REGEX.test(cleanSecApn)) {
        setError('Secondary SIM APN must be 2–40 valid hostname characters (no spaces).');
        return;
      }
    }
    const cleanVts = dev.vtsNumber.trim().toUpperCase();
    if (cleanVts && !VTS_REGEX.test(cleanVts)) {
      setError('VTS Serial Number must be 3–32 characters using [A-Z, 0-9, -, _, /, .].');
      return;
    }
    const cleanIccid = dev.iccid.trim().toUpperCase();
    if (cleanIccid && !ICCID_REGEX.test(cleanIccid)) {
      setError('eSIM ICCID must be 18–22 alphanumeric characters (no spaces).');
      return;
    }
    const minSos = dev.protocol === 'AIS140' ? 1 : 0;
    const rawSos = dev.sosCount.trim();
    const parsedSos = rawSos === '' ? (dev.protocol === 'AIS140' ? 2 : 1) : Number(rawSos);
    if (!Number.isInteger(parsedSos) || parsedSos < minSos || parsedSos > 8) {
      setError(
        dev.protocol === 'AIS140'
          ? 'AIS-140 devices require between 1 and 8 SOS panic buttons.'
          : 'SOS Panic Buttons must be a whole number between 0 and 8.'
      );
      return;
    }
    const effectiveIsAis140 = dev.protocol === 'AIS140' ? dev.isAis140 : false;
    const effectiveHasNavic = dev.protocol === 'AIS140' ? dev.hasNavic : false;

    setSaving(true);
    try {
      const created = await apiFetch<StockDevice>('/api/devices', {
        method: 'POST',
        body: JSON.stringify({
          tenantId: effectiveTenantId || undefined,
          imei: cleanImei,
          protocol: dev.protocol,
          deviceModel: dev.deviceModel.trim() || undefined,
          vtsNumber: cleanVts || undefined,
          iccid: cleanIccid || undefined,
          simNumber: dev.simNumber.trim(),
          simProvider: dev.simProvider,
          simApn: cleanApn || APN_BY_PROVIDER[dev.simProvider] || 'airteliot.com',
          ...(cleanSecSim
            ? {
                secondarySimNumber: cleanSecSim,
                secondarySimProvider: dev.secondarySimProvider,
                secondarySimApn: cleanSecApn || APN_BY_PROVIDER[dev.secondarySimProvider] || 'jionet',
              }
            : {}),
          isAis140: effectiveIsAis140,
          hasNavic: effectiveHasNavic,
          sosCount: parsedSos,
        }),
      });
      setStockDevices((prev) => [created, ...prev.filter((d) => d.id !== created.id)]);
      onDeviceRegistered?.(created.imei);
      setDev(initialDevice);
      showToast?.(`Device ${created.imei} (${created.protocol}) saved!`);

      if (advanceNext) {
        const matchedTenant = allTenants.find((t) => t.id === (created.tenantId || effectiveTenantId));
        if (carriedTransporter && carriedTransporter.id === (created.tenantId || effectiveTenantId)) {
          applyTransporterAutofillToVehicle(carriedTransporter);
        } else if (matchedTenant) {
          const snapshot: CarriedTransporter = {
            id: matchedTenant.id,
            name: matchedTenant.name,
            type: matchedTenant.type,
            status: matchedTenant.status,
            loginEmail: matchedTenant.email,
            phone: matchedTenant.phone,
            city: matchedTenant.city,
            state: matchedTenant.state,
            subscriptionDueDate: matchedTenant.subscriptionDueDate,
          };
          setCarriedTransporter(snapshot);
          applyTransporterAutofillToVehicle(snapshot);
        }
        applyDeviceAutofillToVehicle(created);
        switchTab('VEHICLE', false);
        setSuccessNote(
          `Transporter & Device (${created.imei} · ${created.protocol}) auto-filled in Add Vehicle.`
        );
      } else {
        setShowStockList(true);
        setSuccessNote(`Device ${created.imei} saved to stock — add another, manage stock below, or pair in Add Vehicle.`);
        bodyScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save device.');
    } finally {
      setSaving(false);
    }
  };

  const handleUseStockDeviceInVehicle = (deviceObj: StockDevice) => {
    const matchedTenant = allTenants.find((t) => t.id === deviceObj.tenantId);
    if (matchedTenant) {
      const snapshot: CarriedTransporter = {
        id: matchedTenant.id,
        name: matchedTenant.name,
        type: matchedTenant.type,
        status: matchedTenant.status,
        loginEmail: matchedTenant.email,
        phone: matchedTenant.phone,
        city: matchedTenant.city,
        state: matchedTenant.state,
        subscriptionDueDate: matchedTenant.subscriptionDueDate,
      };
      setCarriedTransporter(snapshot);
      applyTransporterAutofillToVehicle(snapshot);
    }
    applyDeviceAutofillToVehicle(deviceObj);
    switchTab('VEHICLE', false);
    setSuccessNote(`Loaded stock device ${deviceObj.imei} (${deviceObj.protocol}) into Add Vehicle.`);
  };

  const handleDeleteStockDevice = async (deviceObj: StockDevice) => {
    setError('');
    setDeletingDeviceId(deviceObj.id);
    try {
      await apiFetch(`/api/devices/${deviceObj.id}`, { method: 'DELETE' });
      const remaining = stockDevices.filter((d) => d.id !== deviceObj.id);
      setStockDevices(remaining);
      if (carriedDevice?.id === deviceObj.id) setCarriedDevice(null);
      if (selectedStockDeviceId === deviceObj.id) {
        setSelectedStockDeviceId(remaining[0]?.id || '');
        if (remaining.length === 0) setVehicleDeviceMode('INLINE');
      }
      showToast?.(`Removed device ${deviceObj.imei} from stock.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete device from stock.');
    } finally {
      setDeletingDeviceId('');
    }
  };

  const handlePickUnregisteredDevice = (u: UnregisteredDevice) => {
    const proto = u.protocol === 'GT06' || u.protocol === 'TELTONIKA' || u.protocol === 'TK103' ? u.protocol : 'AIS140';
    setDev((prev) => ({
      ...prev,
      imei: u.imei.replace(/\D/g, '').slice(0, 15),
      protocol: proto,
      isAis140: proto === 'AIS140',
      hasNavic: proto === 'AIS140',
      deviceModel: KNOWN_DEFAULT_MODELS.has(prev.deviceModel)
        ? DEFAULT_DEVICE_MODELS[proto]
        : prev.deviceModel,
      sosCount: proto === 'AIS140' ? (prev.sosCount === '0' ? '2' : prev.sosCount || '2') : prev.sosCount === '2' ? '1' : prev.sosCount,
    }));
    setError('');
    setSuccessNote(`Auto-filled live detected hardware IMEI ${u.imei} (${proto} · ${u.packetCount} packets received).`);
  };

  // Independent Save & Next (stay to add another) / Save & Close for Tab 3: Add Vehicle
  const handleSaveVehicle = async (addAnother: boolean) => {
    setError('');
    setSuccessNote('');

    if (effectiveTenant?.status === 'SUSPENDED') {
      setError(
        `Cannot register a vehicle under suspended account "${effectiveTenant.name}". Select an active transporter first.`
      );
      return;
    }
    if (!isValidIndianReg(veh.regNumber)) {
      setError('Enter a valid Indian Vehicle Registration Number (e.g. RJ14 VT 9999 or 22 BH 1234 AA).');
      return;
    }
    if (veh.driverPhone.trim() && !isValidIndianPhone(veh.driverPhone)) {
      setError('Driver Phone must be a valid 10-digit Indian mobile number (starting with 6–9).');
      return;
    }
    let odometerKmVal = 0;
    if (veh.odometerKm.trim() !== '') {
      odometerKmVal = Number(veh.odometerKm);
      if (!Number.isFinite(odometerKmVal) || odometerKmVal < 0 || odometerKmVal > 2_000_000) {
        setError('Initial Odometer must be between 0 and 2,000,000 km.');
        return;
      }
    }
    let fuelCapacityVal = 0;
    if (veh.category !== 'EV' && veh.fuelCapacity.trim() !== '') {
      fuelCapacityVal = Number(veh.fuelCapacity);
      if (!Number.isFinite(fuelCapacityVal) || fuelCapacityVal < 0 || fuelCapacityVal > 5000) {
        setError('Fuel Tank Capacity must be between 0 and 5,000 L.');
        return;
      }
    }
    let overspeedLimitVal: number | undefined;
    if (veh.overspeedLimit.trim() !== '') {
      const lim = Number(veh.overspeedLimit);
      if (!Number.isFinite(lim) || lim < 20 || lim > 200) {
        setError('Overspeed Limit must be between 20 and 200 km/h.');
        return;
      }
      overspeedLimitVal = Math.round(lim);
    }
    const cleanRto = veh.rtoCode.trim().toUpperCase();
    if (cleanRto && !isValidRtoCode(cleanRto)) {
      setError('RTO Code must be a valid 4-character Indian code (e.g. RJ-14).');
      return;
    }
    const cleanChassis = veh.chassisNumber.trim().toUpperCase();
    if (cleanChassis && !CHASSIS_ENGINE_REGEX.test(cleanChassis)) {
      setError('Chassis Number must be 3–40 characters (letters, digits, -, /).');
      return;
    }
    const cleanEngine = veh.engineNumber.trim().toUpperCase();
    if (cleanEngine && !CHASSIS_ENGINE_REGEX.test(cleanEngine)) {
      setError('Engine Number must be 3–40 characters (letters, digits, -, /).');
      return;
    }
    if (veh.planExpiry && !isValidCalendarDateStr(veh.planExpiry)) {
      setError('Plan Expiry must be a valid calendar date (YYYY-MM-DD).');
      return;
    }

    let imei = '';
    let simNumber = '';
    let protocol: 'AIS140' | 'GT06' | 'TELTONIKA' | 'TK103' = 'AIS140';
    let deviceModel: string | undefined;
    let vtsNumber: string | undefined;
    let iccid: string | undefined;
    let simProvider = 'Airtel IoT';
    let simApn = 'airteliot.com';
    let secondarySimNumber: string | undefined;
    let secondarySimProvider: string | undefined;
    let secondarySimApn: string | undefined;
    let isAis140 = true;
    let hasNavic = true;
    let sosCount: string | undefined;
    let pairedStockId = '';

    if (vehicleDeviceMode === 'STOCK' && stockDevices.length > 0) {
      const picked = stockDevices.find((d) => d.id === selectedStockDeviceId) || stockDevices[0];
      if (!picked) {
        setError('Select a saved device or switch to Enter Inline.');
        return;
      }
      pairedStockId = picked.id;
      imei = picked.imei;
      simNumber = picked.simNumber;
      protocol = picked.protocol;
      deviceModel = picked.deviceModel;
      vtsNumber = picked.vtsNumber;
      iccid = picked.iccid;
      simProvider = picked.simProvider;
      simApn = picked.simApn;
      secondarySimNumber = picked.secondarySimNumber;
      secondarySimProvider = picked.secondarySimProvider;
      secondarySimApn = picked.secondarySimApn;
      isAis140 = picked.isAis140;
      hasNavic = picked.hasNavic;
      sosCount = String(picked.sosCount ?? (picked.protocol === 'AIS140' ? 2 : 1));
    } else {
      const cleanInlineImei = inlineDev.imei.trim();
      if (!/^\d{15}$/.test(cleanInlineImei)) {
        setError('Enter a valid 15-digit numeric IMEI (or select a saved device from Step 2).');
        return;
      }
      if (/^0{15}$/.test(cleanInlineImei)) {
        setError('IMEI cannot be all zeros.');
        return;
      }
      if (!isValidSimNumber(inlineDev.simNumber)) {
        setError('Enter a valid M2M SIM Number (10–22 digits only).');
        return;
      }
      const cleanInlineApn = inlineDev.simApn.trim();
      if (cleanInlineApn && !APN_REGEX.test(cleanInlineApn)) {
        setError('Primary SIM APN must be 2–40 valid hostname characters (no spaces).');
        return;
      }
      const inlineSec = inlineDev.secondarySimNumber.trim();
      const inlineSecApn = inlineDev.secondarySimApn.trim();
      if (inlineSec) {
        if (!isValidSimNumber(inlineSec)) {
          setError('Secondary SIM Number must be 10–22 digits only.');
          return;
        }
        if (inlineSec.replace(/\D/g, '') === inlineDev.simNumber.trim().replace(/\D/g, '')) {
          setError('Secondary SIM Number must be different from Primary SIM Number.');
          return;
        }
        if (inlineSecApn && !APN_REGEX.test(inlineSecApn)) {
          setError('Secondary SIM APN must be 2–40 valid hostname characters (no spaces).');
          return;
        }
        secondarySimNumber = inlineSec;
        secondarySimProvider = inlineDev.secondarySimProvider;
        secondarySimApn = inlineSecApn || APN_BY_PROVIDER[inlineDev.secondarySimProvider] || 'jionet';
      }
      imei = cleanInlineImei;
      simNumber = inlineDev.simNumber.trim();
      protocol = inlineDev.protocol;
      simProvider = inlineDev.simProvider;
      simApn = cleanInlineApn || APN_BY_PROVIDER[inlineDev.simProvider] || 'airteliot.com';
      isAis140 = protocol === 'AIS140' ? inlineDev.isAis140 : false;
      hasNavic = protocol === 'AIS140' ? inlineDev.hasNavic : false;
    }

    const attributes: Record<string, string> = {};
    if (iccid) attributes.iccid = iccid;
    if (sosCount !== undefined) attributes.sosCount = sosCount;
    if (overspeedLimitVal !== undefined) attributes.overspeedLimitKmph = String(overspeedLimitVal);
    if (cleanChassis) attributes.chassisNumber = cleanChassis;
    if (cleanEngine) attributes.engineNumber = cleanEngine;
    if (cleanRto) {
      const rc = cleanRto.replace(/[\s-]/g, '');
      attributes.rtoCode = `${rc.slice(0, 2)}-${rc.slice(2)}`;
    }

    setSaving(true);
    try {
      const createdVehicle = await apiFetch<Vehicle>('/api/vehicles', {
        method: 'POST',
        body: JSON.stringify({
          tenantId: effectiveTenantId || undefined,
          regNumber: veh.regNumber.trim().toUpperCase(),
          alias: veh.alias.trim() || veh.regNumber.trim().toUpperCase(),
          category: veh.category,
          groupName: veh.groupName.trim() || 'General',
          imei,
          vtsNumber,
          protocol,
          deviceModel,
          isAis140,
          hasNavic,
          simNumber,
          simProvider,
          simApn,
          ...(secondarySimNumber
            ? {
                secondarySimNumber,
                secondarySimProvider,
                secondarySimApn,
              }
            : {}),
          driverName: veh.driverName.trim() || undefined,
          driverPhone: veh.driverPhone.trim() || undefined,
          odometerKm: odometerKmVal,
          fuelCapacity: veh.category === 'EV' ? 0 : fuelCapacityVal,
          planTerm: veh.planTerm,
          planExpiry: veh.planExpiry || undefined,
          attributes,
        }),
      });
      onVehicleCreated(createdVehicle);
      showToast?.(`Saved ${createdVehicle.regNumber} (${createdVehicle.protocol})`);

      const remaining = stockDevices.filter((d) => d.id !== pairedStockId && d.imei !== imei);
      setStockDevices(remaining);

      if (addAnother) {
        setVeh({
          ...initialVehicle,
          groupName: carriedTransporter?.name || veh.groupName || 'General',
          planExpiry: carriedTransporter?.subscriptionDueDate || veh.planExpiry || dateKeyIst(365),
        });
        setRtoTouched(false);
        setCarriedDevice(null);
        setInlineDev({
          imei: '',
          protocol: 'AIS140',
          simNumber: '',
          simProvider: 'Airtel IoT',
          simApn: 'airteliot.com',
          secondarySimNumber: '',
          secondarySimProvider: 'Jio',
          secondarySimApn: 'jionet',
          isAis140: true,
          hasNavic: true,
        });
        if (remaining.length > 0) {
          setSelectedStockDeviceId(remaining[0].id);
          setVehicleDeviceMode('STOCK');
        } else {
          setSelectedStockDeviceId('');
          setVehicleDeviceMode('INLINE');
        }
        setSuccessNote(`Registered ${createdVehicle.regNumber} — transporter details kept for next vehicle!`);
        bodyScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save vehicle.');
    } finally {
      setSaving(false);
    }
  };

  const activeStockDevice =
    vehicleDeviceMode === 'STOCK' && stockDevices.length > 0
      ? stockDevices.find((d) => d.id === selectedStockDeviceId) || stockDevices[0]
      : null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (saving) return;
        if (activeTab === 'TRANSPORTER') void handleSaveTransporter(true);
        else if (activeTab === 'DEVICE') void handleSaveDevice(true);
        else void handleSaveVehicle(true);
      }}
      autoComplete="off"
      className="flex min-h-0 flex-1 flex-col"
    >
      {/* Pinned 3-Step Tab Strip */}
      <div className="no-scrollbar flex shrink-0 overflow-x-auto border-b border-vt-line">
        {WIZARD_TABS.map((t, idx) => {
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => switchTab(t.key)}
              className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-xs font-bold transition ${
                active
                  ? 'border-vt-green bg-vt-greenSoft/60 text-vt-green'
                  : 'border-transparent text-vt-muted hover:text-vt-ink'
              }`}
            >
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-extrabold ${
                  active ? 'bg-vt-green text-white' : 'bg-vt-surface2 text-vt-muted'
                }`}
              >
                {idx + 1}
              </span>
              {t.label}
              {t.key === 'DEVICE' && stockDevices.length > 0 && (
                <span className="rounded-full bg-vt-greenSoft px-1.5 py-0.5 text-[9px] font-extrabold text-vt-green">
                  {stockDevices.length} stock
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Fixed-Height Scrollable Tab Body (identical modal box size across ALL 3 tabs!) */}
      <div ref={bodyScrollRef} className="min-h-0 flex-1 space-y-3.5 overflow-y-auto py-3.5 pr-1">
        {successNote && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-vt-greenSoft px-3 py-2 text-xs font-bold text-vt-green dark:border-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successNote}</span>
          </div>
        )}

        {/* STEP 1: ADD TRANSPORTER */}
        {activeTab === 'TRANSPORTER' && (
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-full border border-vt-line bg-vt-surface2 p-0.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => {
                    setTransporterMode('EXISTING');
                    setError('');
                  }}
                  className={`rounded-full px-3.5 py-1.5 transition ${
                    transporterMode === 'EXISTING' ? 'bg-vt-green text-white shadow-sm' : 'text-vt-muted hover:text-vt-ink'
                  }`}
                >
                  Select Existing Transporter
                </button>
                {canCreateTenant && (
                  <button
                    type="button"
                    onClick={() => {
                      setTransporterMode('NEW');
                      setError('');
                    }}
                    className={`rounded-full px-3.5 py-1.5 transition ${
                      transporterMode === 'NEW' ? 'bg-vt-orange text-white shadow-sm' : 'text-vt-muted hover:text-vt-ink'
                    }`}
                  >
                    + Create New Transporter
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!canCreateTenant && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-vt-line bg-vt-surface2 px-2.5 py-1 text-[10px] font-bold text-vt-muted">
                    <Lock className="h-3 w-3" /> Existing Accounts Only
                  </span>
                )}
                {carriedTransporter && (
                  <span className="rounded-full bg-vt-greenSoft px-3 py-1 text-[11px] font-bold text-vt-green">
                    Linked: {carriedTransporter.name}
                    {carriedTransporter.status === 'SUSPENDED' ? ' (SUSPENDED)' : ''}
                  </span>
                )}
              </div>
            </div>

            {transporterMode === 'EXISTING' ? (
              <div className="space-y-2 rounded-xl border border-vt-line bg-vt-surface2 p-4">
                <label htmlFor="wz-existing-tenant" className="block text-xs font-bold text-vt-ink">
                  Assign Devices &amp; Vehicles To Existing Transporter *
                </label>
                <WizardSelect
                  id="wz-existing-tenant"
                  value={effectiveTenantId}
                  onChange={(e) => setSelectedTenantId(e.target.value)}
                  className="py-2.5"
                >
                  {allTenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.type} · {t.city || 'India'} · {t.status})
                    </option>
                  ))}
                </WizardSelect>
                <p className="text-[11px] text-vt-muted">
                  Click <b>Save &amp; Next</b> to auto-fill this transporter into <b>Add Device</b> &amp; <b>Add Vehicle</b>, or click any tab above directly.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Section 1: Account & Login Credentials */}
                <div className="space-y-2.5 rounded-xl border border-vt-line bg-vt-surface2/70 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-vt-green">
                      <ShieldCheck className="h-3.5 w-3.5" /> Account &amp; Login Credentials
                    </span>
                    {computedLoginId && (
                      <span className="truncate font-mono text-[10px] font-semibold text-vt-muted">
                        Login ID: <b className="text-vt-ink">{computedLoginId}</b>
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Username *</label>
                      <input
                        name="vt_new_transporter_user"
                        autoComplete="off"
                        value={tr.username}
                        onChange={(e) => setTr({ ...tr, username: e.target.value })}
                        placeholder="e.g. surya_fleet"
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                      />
                      <p className="mt-0.5 text-[10px] text-vt-muted">3–60 chars [A-z, 0-9, _, -, *, @]</p>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Password *</label>
                      <div className="relative mt-1">
                        <input
                          name="vt_new_transporter_pwd"
                          autoComplete="new-password"
                          type={showPwd ? 'text' : 'password'}
                          value={tr.password}
                          onChange={(e) => setTr({ ...tr, password: e.target.value })}
                          placeholder="Min 8 characters"
                          className="vt-pill-input w-full bg-vt-card py-1.5 pl-3 pr-9 text-xs text-vt-ink"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPwd((s) => !s)}
                          aria-label="Toggle password visibility"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-vt-muted"
                        >
                          {showPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                      <p className={`mt-0.5 text-[10px] font-semibold ${tr.password.length >= 8 ? 'text-vt-green' : 'text-vt-muted'}`}>
                        {tr.password.length === 0
                          ? 'Minimum 8 characters'
                          : tr.password.length >= 8
                            ? 'Strong length ✓'
                            : `${8 - tr.password.length} more chars needed`}
                      </p>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Confirm Password *</label>
                      <div className="relative mt-1">
                        <input
                          name="vt_new_transporter_pwd2"
                          autoComplete="new-password"
                          type={showConfirmPwd ? 'text' : 'password'}
                          value={tr.confirmPassword}
                          onChange={(e) => setTr({ ...tr, confirmPassword: e.target.value })}
                          placeholder="Re-enter password"
                          className={`vt-pill-input w-full bg-vt-card py-1.5 pl-3 pr-9 text-xs text-vt-ink ${
                            pwdMismatch ? 'border-red-500' : ''
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPwd((s) => !s)}
                          aria-label="Toggle confirm password visibility"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-vt-muted"
                        >
                          {showConfirmPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                      {pwdMismatch && <p className="mt-0.5 text-[10px] font-bold text-red-600">Passwords do not match</p>}
                      {pwdMatched && <p className="mt-0.5 text-[10px] font-bold text-vt-green">Passwords match ✓</p>}
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Company Name *</label>
                      <input
                        value={tr.companyName}
                        onChange={(e) => setTr({ ...tr, companyName: e.target.value })}
                        placeholder="e.g. Surya Logistics"
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Account Tier *</label>
                      <WizardSelect
                        value={tr.type}
                        onChange={(e) => setTr({ ...tr, type: e.target.value as typeof tr.type })}
                        className="mt-1 py-1.5"
                      >
                        <option value="CLIENT">Client / Transporter</option>
                        <option value="PERSONAL">Personal Owner</option>
                        <option value="SUB_DEALER">Sub-Dealer</option>
                        <option value="DEALER">Dealer</option>
                        <option value="RESELLER">Reseller</option>
                      </WizardSelect>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Parent Organization</label>
                      <WizardSelect
                        value={tr.parentId}
                        onChange={(e) => setTr({ ...tr, parentId: e.target.value })}
                        className="mt-1 py-1.5"
                      >
                        {allTenants.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.type})
                          </option>
                        ))}
                      </WizardSelect>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-bold text-vt-ink">
                        GSTIN <span className="font-normal text-vt-muted">(Optional — 15 chars for GST invoices)</span>
                      </label>
                      <input
                        maxLength={15}
                        value={tr.gstin}
                        onChange={(e) =>
                          setTr({ ...tr, gstin: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15) })
                        }
                        placeholder="e.g. 08AABCV1234K1Z5"
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs uppercase text-vt-ink"
                      />
                    </div>
                  </div>
                </div>

                {/* Section 2: Contact & Regional Settings */}
                <div className="space-y-2.5 rounded-xl border border-vt-line bg-vt-surface2/70 p-3.5">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-vt-green">
                    <Building2 className="h-3.5 w-3.5" /> Contact &amp; Regional Settings
                  </span>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">
                        Contact Name <span className="font-normal text-vt-muted">(Optional)</span>
                      </label>
                      <input
                        value={tr.contactName}
                        onChange={(e) => setTr({ ...tr, contactName: e.target.value })}
                        placeholder="Contact Person"
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">
                        Email <span className="font-normal text-vt-muted">(Optional — used as Login ID)</span>
                      </label>
                      <input
                        type="email"
                        value={tr.email}
                        onChange={(e) => setTr({ ...tr, email: e.target.value })}
                        placeholder="ops@company.com"
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">
                        Phone <span className="font-normal text-vt-muted">(Optional, 10 digits)</span>
                      </label>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        value={tr.phone}
                        onChange={(e) => setTr({ ...tr, phone: sanitizePhoneInput(e.target.value) })}
                        placeholder="10-digit mobile"
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">
                        Address <span className="font-normal text-vt-muted">(Optional)</span>
                      </label>
                      <input
                        value={tr.address}
                        onChange={(e) => setTr({ ...tr, address: e.target.value })}
                        placeholder="Street / Area"
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] font-bold text-vt-ink">City</label>
                        <input
                          value={tr.city}
                          onChange={(e) => setTr({ ...tr, city: e.target.value })}
                          placeholder="City"
                          className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-vt-ink">State</label>
                        <input
                          value={tr.state}
                          onChange={(e) => setTr({ ...tr, state: e.target.value })}
                          placeholder="State"
                          className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Timezone *</label>
                      <WizardSelect
                        value={tr.timezone}
                        onChange={(e) => setTr({ ...tr, timezone: e.target.value })}
                        className="mt-1 py-1.5"
                      >
                        <option value="Asia/Kolkata">(GMT+5:30) Asia/Kolkata</option>
                        <option value="UTC">(GMT+0:00) UTC</option>
                        <option value="Asia/Dubai">(GMT+4:00) Asia/Dubai</option>
                        <option value="Asia/Singapore">(GMT+8:00) Asia/Singapore</option>
                      </WizardSelect>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Language *</label>
                      <WizardSelect
                        value={tr.defaultLanguage}
                        onChange={(e) => setTr({ ...tr, defaultLanguage: e.target.value as 'en' | 'hi' | 'ta' })}
                        className="mt-1 py-1.5"
                      >
                        <option value="en">English</option>
                        <option value="hi">Hindi</option>
                        <option value="ta">Tamil</option>
                      </WizardSelect>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Inactive Threshold (hrs) *</label>
                      <WizardSelect
                        value={tr.inactiveTimeHours}
                        onChange={(e) => setTr({ ...tr, inactiveTimeHours: e.target.value })}
                        className="mt-1 py-1.5"
                      >
                        {['6', '12', '24', '48', '72'].map((h) => (
                          <option key={h} value={h}>
                            {h} hours
                          </option>
                        ))}
                      </WizardSelect>
                    </div>
                  </div>
                </div>

                {/* Section 3: Subscription & Geo-Rules */}
                <div className="space-y-2.5 rounded-xl border border-vt-line bg-vt-surface2/70 p-3.5">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-vt-green">
                    <MapPin className="h-3.5 w-3.5" /> Subscription &amp; Geo-Rules
                  </span>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Subscription Start Date *</label>
                      <input
                        type="date"
                        value={tr.subscriptionStartDate}
                        onChange={(e) => {
                          const nextStart = e.target.value;
                          setTr((prev) => {
                            const nextDue = prev.subscriptionDueDate < nextStart ? nextStart : prev.subscriptionDueDate;
                            const nextExt =
                              prev.subscriptionExtendDate && prev.subscriptionExtendDate < nextDue
                                ? nextDue
                                : prev.subscriptionExtendDate;
                            return {
                              ...prev,
                              subscriptionStartDate: nextStart,
                              subscriptionDueDate: nextDue,
                              subscriptionExtendDate: nextExt,
                            };
                          });
                        }}
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Subscription Due Date *</label>
                      <input
                        type="date"
                        min={tr.subscriptionStartDate}
                        value={tr.subscriptionDueDate}
                        onChange={(e) => {
                          const nextDue = e.target.value;
                          setTr((prev) => ({
                            ...prev,
                            subscriptionDueDate: nextDue,
                            subscriptionExtendDate:
                              !prev.subscriptionExtendDate ||
                              prev.subscriptionExtendDate === prev.subscriptionDueDate ||
                              prev.subscriptionExtendDate < nextDue
                                ? nextDue
                                : prev.subscriptionExtendDate,
                          }));
                        }}
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">
                        Extend Date <span className="font-normal text-vt-muted">(Optional)</span>
                      </label>
                      <input
                        type="date"
                        min={tr.subscriptionDueDate}
                        value={tr.subscriptionExtendDate}
                        onChange={(e) => setTr({ ...tr, subscriptionExtendDate: e.target.value })}
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">
                        Expiry Grace Count <span className="font-normal text-vt-muted">(0–365)</span>
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={365}
                        value={tr.subscriptionExpiryCount}
                        onChange={(e) => setTr({ ...tr, subscriptionExpiryCount: e.target.value })}
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Nearest POI Radius (Km)</label>
                      <input
                        type="number"
                        min={0.05}
                        max={100}
                        step="0.1"
                        placeholder="Default 0.5 km"
                        value={tr.nearestPoiRadiusKm}
                        onChange={(e) => setTr({ ...tr, nearestPoiRadiusKm: e.target.value })}
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Min Address Distance (Km)</label>
                      <input
                        type="number"
                        min={0.01}
                        max={100}
                        step="0.05"
                        placeholder="Default 0.05 km"
                        value={tr.minAddressDistanceKm}
                        onChange={(e) => setTr({ ...tr, minAddressDistanceKm: e.target.value })}
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-vt-ink">Data Retention (Days)</label>
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        placeholder="Default 180 days"
                        value={tr.dataRestrictionDays}
                        onChange={(e) => setTr({ ...tr, dataRestrictionDays: e.target.value })}
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                      />
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-vt-ink">
                        <input
                          type="checkbox"
                          checked={tr.active}
                          onChange={(e) => setTr({ ...tr, active: e.target.checked })}
                          className="accent-[#0e7a3d]"
                        />
                        Account Active
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-x-6 gap-y-1.5 border-t border-vt-line pt-2.5 text-xs font-semibold text-vt-ink">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={tr.overwriteSubscriptionForAll}
                        onChange={(e) => setTr({ ...tr, overwriteSubscriptionForAll: e.target.checked })}
                        className="accent-[#0e7a3d]"
                      />
                      Overwrite Subscription for all vehicles
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={tr.inactiveAfterExpiry}
                        onChange={(e) => setTr({ ...tr, inactiveAfterExpiry: e.target.checked })}
                        className="accent-[#0e7a3d]"
                      />
                      Auto-inactivate vehicles after subscription expires
                    </label>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STEP 2: ADD DEVICE (Auto-fills Transporter from Step 1 Save & Next, or works standalone!) */}
        {activeTab === 'DEVICE' && (
          <div className="space-y-3">
            {/* Detected Live Hardware Bar (shows only when unregistered AIS-140/GT06 packets arrived) */}
            {unregisteredDevices.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 dark:border-amber-900/60 dark:bg-amber-950/30">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                    <Radio className="h-3.5 w-3.5" /> Detected Live Hardware ({unregisteredDevices.length}) — Click to auto-fill
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {unregisteredDevices.slice(0, 6).map((u) => (
                    <button
                      key={u.imei}
                      type="button"
                      onClick={() => handlePickUnregisteredDevice(u)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-vt-card px-2.5 py-1 font-mono text-[10px] font-bold text-vt-ink transition hover:border-vt-green hover:text-vt-green dark:border-amber-800"
                    >
                      <span>{u.imei}</span>
                      <span className="rounded bg-vt-orangeSoft px-1 py-0.5 text-[9px] font-extrabold text-vt-orange">
                        {u.protocol}
                      </span>
                      <span className="text-vt-muted">{u.packetCount} pkts</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Section 1: Transporter Assignment & Live Unassigned Stock Bar */}
            <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-vt-line bg-vt-surface2/70 p-3 sm:grid-cols-2">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="wz-device-tenant" className="text-[11px] font-bold text-vt-ink">
                    Assign Device To Transporter *
                  </label>
                  {carriedTransporter && carriedTransporter.id === effectiveTenantId && (
                    <span className="rounded-full bg-vt-greenSoft px-2 py-0.5 text-[9px] font-extrabold text-vt-green">
                      Auto-filled
                    </span>
                  )}
                </div>
                <WizardSelect
                  id="wz-device-tenant"
                  value={effectiveTenantId}
                  onChange={(e) => setSelectedTenantId(e.target.value)}
                  className="mt-1 py-1.5"
                >
                  {allTenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.type} · {t.city || 'India'} · {t.status})
                    </option>
                  ))}
                </WizardSelect>
                {effectiveTenant?.status === 'SUSPENDED' ? (
                  <p className="mt-1 flex items-center gap-1 text-[10px] font-bold text-red-600">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    Suspended account — activate this transporter or choose an active one before saving hardware.
                  </p>
                ) : carriedTransporter && carriedTransporter.id === effectiveTenantId ? (
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-semibold text-vt-muted">
                    <Building2 className="h-3 w-3 text-vt-green" />
                    {carriedTransporter.contactName && <span>{carriedTransporter.contactName}</span>}
                    {carriedTransporter.phone && <span>· {carriedTransporter.phone}</span>}
                    {carriedTransporter.city && (
                      <span>
                        · {carriedTransporter.city}
                        {carriedTransporter.state ? `, ${carriedTransporter.state}` : ''}
                      </span>
                    )}
                    {carriedTransporter.subscriptionDueDate && (
                      <span>· Due: {carriedTransporter.subscriptionDueDate}</span>
                    )}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-col justify-center">
                <button
                  type="button"
                  onClick={() => setShowStockList((s) => !s)}
                  className="flex w-full items-center justify-between rounded-xl border border-vt-line bg-vt-card px-3 py-2 text-left text-xs transition hover:border-vt-green"
                >
                  <div className="flex items-center gap-2">
                    <Cpu className="h-4 w-4 shrink-0 text-vt-green" />
                    <div>
                      <div className="font-bold text-vt-ink">Unassigned Device Stock</div>
                      <div className="text-[10px] text-vt-muted">
                        {stockLoading
                          ? 'Loading inventory...'
                          : stockDevices.length === 0
                            ? 'Saved here & auto-filled in Add Vehicle'
                            : `${selectedTenantStockCount} for selected · Click to ${showStockList ? 'hide' : 'view / pair'}`}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-full bg-vt-greenSoft px-2.5 py-0.5 font-display text-xs font-extrabold text-vt-green">
                      {stockDevices.length}
                    </span>
                    {stockDevices.length > 0 &&
                      (showStockList ? (
                        <ChevronUp className="h-3.5 w-3.5 text-vt-muted" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-vt-muted" />
                      ))}
                  </div>
                </button>
                {stockLoadError && (
                  <div className="mt-1 flex items-center justify-between gap-2 text-[10px] font-bold text-red-600">
                    <span className="truncate">{stockLoadError}</span>
                    <button
                      type="button"
                      onClick={() => void fetchStockDevices()}
                      className="inline-flex shrink-0 items-center gap-1 underline"
                    >
                      <RefreshCw className="h-2.5 w-2.5" /> Retry
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Expandable Saved Unassigned Device Stock Inventory Tray */}
            {showStockList && stockDevices.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-emerald-200/80 bg-vt-greenSoft/30 p-3 dark:border-emerald-900/60">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-vt-green">
                    Saved Unassigned Stock ({stockDevices.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => void fetchStockDevices()}
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-vt-muted hover:text-vt-green"
                  >
                    <RefreshCw className="h-3 w-3" /> Refresh
                  </button>
                </div>
                <div className="max-h-36 space-y-1.5 overflow-y-auto pr-0.5">
                  {stockDevices.map((d) => (
                    <div
                      key={d.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-vt-line bg-vt-card px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-bold text-vt-ink">{d.imei}</span>
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[9px] font-extrabold ${
                              d.protocol === 'AIS140'
                                ? 'bg-vt-orangeSoft text-vt-orange'
                                : 'bg-vt-surface2 text-vt-muted'
                            }`}
                          >
                            {d.protocol} :{protocolPort(d.protocol)}
                          </span>
                          <span className="text-[10px] font-semibold text-vt-muted">
                            {tenantNameById.get(d.tenantId) || d.tenantId}
                          </span>
                        </div>
                        <div className="truncate text-[10px] text-vt-muted">
                          SIM1 {d.simNumber} · {d.simProvider} ({d.simApn})
                          {d.secondarySimNumber
                            ? ` · SIM2 ${d.secondarySimNumber} (${d.secondarySimProvider || 'Fallback'})`
                            : ''}
                          {d.vtsNumber ? ` · VTS ${d.vtsNumber}` : ''}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleUseStockDeviceInVehicle(d)}
                          className="inline-flex items-center gap-1 rounded-full bg-vt-greenSoft px-2.5 py-1 text-[10px] font-bold text-vt-green transition hover:bg-vt-green hover:text-white"
                        >
                          Pair <ArrowRight className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={deletingDeviceId === d.id}
                          onClick={() => void handleDeleteStockDevice(d)}
                          aria-label={`Delete stock device ${d.imei}`}
                          className="rounded-full p-1 text-vt-muted transition hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Section 2: Hardware & Protocol Configuration */}
            <div className="space-y-2.5 rounded-xl border border-vt-line bg-vt-surface2/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-vt-green">
                  <Cpu className="h-3.5 w-3.5" /> Hardware &amp; Protocol Configuration
                </span>
                <span className="rounded-full border border-vt-line bg-vt-card px-2 py-0.5 font-mono text-[10px] font-bold text-vt-ink">
                  TCP :{protocolPort(dev.protocol)}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="wz-dev-imei" className="text-[11px] font-bold text-vt-ink">
                      IMEI Number (15 digits) *
                    </label>
                    <span
                      className={`font-mono text-[10px] font-bold ${
                        devImeiInStock
                          ? 'text-red-600'
                          : devImeiTrim.length === 15
                            ? 'text-vt-green'
                            : 'text-vt-muted'
                      }`}
                    >
                      {devImeiTrim.length}/15
                    </span>
                  </div>
                  <input
                    id="wz-dev-imei"
                    name="vt_device_imei"
                    autoComplete="off"
                    inputMode="numeric"
                    maxLength={15}
                    value={dev.imei}
                    onChange={(e) => setDev({ ...dev, imei: e.target.value.replace(/\D/g, '').slice(0, 15) })}
                    placeholder="860000000001234"
                    className={`vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs text-vt-ink ${
                      devImeiInStock ? 'border-red-500' : ''
                    }`}
                  />
                  {devImeiInStock ? (
                    <p className="mt-0.5 text-[10px] font-bold text-red-600">IMEI already exists in unassigned stock.</p>
                  ) : devImeiTrim.length === 15 ? (
                    <p className={`mt-0.5 text-[10px] font-semibold ${devImeiLuhnOk ? 'text-vt-green' : 'text-amber-600'}`}>
                      {/^0{15}$/.test(devImeiTrim)
                        ? 'All-zero IMEI is invalid'
                        : devImeiLuhnOk
                          ? 'Valid 15-digit IMEI (Luhn ✓)'
                          : '15 digits entered (non-standard Luhn — verify sticker)'}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="wz-dev-proto" className="text-[11px] font-bold text-vt-ink">
                    Protocol (Hardware Port) *
                  </label>
                  <WizardSelect
                    id="wz-dev-proto"
                    value={dev.protocol}
                    onChange={(e) => {
                      const proto = e.target.value as 'AIS140' | 'GT06';
                      setDev((prev) => ({
                        ...prev,
                        protocol: proto,
                        isAis140: proto === 'AIS140',
                        hasNavic: proto === 'AIS140',
                        deviceModel: KNOWN_DEFAULT_MODELS.has(prev.deviceModel.trim())
                          ? DEFAULT_DEVICE_MODELS[proto]
                          : prev.deviceModel,
                        sosCount:
                          proto === 'AIS140'
                            ? prev.sosCount === '0' || prev.sosCount === '1'
                              ? '2'
                              : prev.sosCount || '2'
                            : prev.sosCount === '2'
                              ? '1'
                              : prev.sosCount,
                      }));
                    }}
                    className="mt-1 py-1.5"
                  >
                    <option value="AIS140">AIS-140 / NavIC (TCP :5170)</option>
                    <option value="GT06">Concox / GT06 / Wetrack (TCP :5023)</option>
                    <option value="TELTONIKA">Teltonika FMB120 (TCP :8501, compat)</option>
                    <option value="TK103">Coban TK103 (TCP :8787, compat)</option>
                  </WizardSelect>
                </div>

                <div>
                  <label htmlFor="wz-dev-model" className="text-[11px] font-bold text-vt-ink">
                    Device Model
                  </label>
                  <input
                    id="wz-dev-model"
                    list="vt-device-models"
                    maxLength={60}
                    value={dev.deviceModel}
                    onChange={(e) => setDev({ ...dev, deviceModel: e.target.value })}
                    placeholder={DEFAULT_DEVICE_MODELS[dev.protocol]}
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                  />
                  <datalist id="vt-device-models">
                    {DEVICE_MODEL_PRESETS.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label htmlFor="wz-dev-vts" className="text-[11px] font-bold text-vt-ink">
                    VTS Serial Number <span className="font-normal text-vt-muted">(Optional)</span>
                  </label>
                  <input
                    id="wz-dev-vts"
                    autoComplete="off"
                    maxLength={32}
                    value={dev.vtsNumber}
                    onChange={(e) =>
                      setDev({
                        ...dev,
                        vtsNumber: e.target.value.toUpperCase().replace(/[^A-Z0-9\-_/.]/g, '').slice(0, 32),
                      })
                    }
                    placeholder="Optional serial / VTS #"
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs uppercase text-vt-ink placeholder:normal-case"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="wz-dev-iccid" className="text-[11px] font-bold text-vt-ink">
                      eSIM ICCID <span className="font-normal text-vt-muted">(Optional)</span>
                    </label>
                    {dev.iccid.length > 0 && (
                      <span
                        className={`font-mono text-[10px] font-bold ${
                          dev.iccid.length >= 18 && dev.iccid.length <= 22 ? 'text-vt-green' : 'text-amber-600'
                        }`}
                      >
                        {dev.iccid.length}/18–22
                      </span>
                    )}
                  </div>
                  <input
                    id="wz-dev-iccid"
                    autoComplete="off"
                    maxLength={22}
                    value={dev.iccid}
                    onChange={(e) =>
                      setDev({
                        ...dev,
                        iccid: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 22),
                      })
                    }
                    placeholder="18–22 char eSIM ICCID"
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs uppercase text-vt-ink placeholder:normal-case"
                  />
                </div>

                <div>
                  <label htmlFor="wz-dev-sos" className="text-[11px] font-bold text-vt-ink">
                    SOS Panic Buttons{' '}
                    <span className="font-normal text-vt-muted">
                      ({dev.protocol === 'AIS140' ? '1–8 required' : '0–8'})
                    </span>
                  </label>
                  <input
                    id="wz-dev-sos"
                    type="number"
                    min={dev.protocol === 'AIS140' ? 1 : 0}
                    max={8}
                    value={dev.sosCount}
                    onChange={(e) => setDev({ ...dev, sosCount: e.target.value })}
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                  />
                </div>
              </div>
            </div>

            {/* Section 3: M2M SIM & Protocol Compliance */}
            <div className="space-y-2.5 rounded-xl border border-vt-line bg-vt-surface2/70 p-3">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-vt-green">
                <Signal className="h-3.5 w-3.5" /> M2M SIM &amp; Compliance
              </span>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="wz-dev-sim" className="text-[11px] font-bold text-vt-ink">
                      M2M SIM Number *
                    </label>
                    <span
                      className={`font-mono text-[10px] font-bold ${
                        devSimInStock
                          ? 'text-red-600'
                          : devSimTrim.length >= 10 && devSimTrim.length <= 22
                            ? 'text-vt-green'
                            : 'text-vt-muted'
                      }`}
                    >
                      {devSimTrim.length} digits
                    </span>
                  </div>
                  <input
                    id="wz-dev-sim"
                    name="vt_device_sim"
                    autoComplete="off"
                    inputMode="numeric"
                    maxLength={22}
                    value={dev.simNumber}
                    onChange={(e) => setDev({ ...dev, simNumber: sanitizeDigitsInput(e.target.value, 22) })}
                    placeholder="10–22 digit SIM / MSISDN"
                    className={`vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs text-vt-ink ${
                      devSimInStock ? 'border-red-500' : ''
                    }`}
                  />
                  {devSimInStock && (
                    <p className="mt-0.5 text-[10px] font-bold text-red-600">SIM already assigned in unassigned stock.</p>
                  )}
                </div>

                <div>
                  <label htmlFor="wz-dev-provider" className="text-[11px] font-bold text-vt-ink">
                    SIM Provider
                  </label>
                  <WizardSelect
                    id="wz-dev-provider"
                    value={dev.simProvider}
                    onChange={(e) => {
                      const nextProvider = e.target.value as typeof dev.simProvider;
                      const knownApns = new Set(Object.values(APN_BY_PROVIDER));
                      setDev((prev) => ({
                        ...prev,
                        simProvider: nextProvider,
                        simApn:
                          !prev.simApn.trim() || knownApns.has(prev.simApn.trim())
                            ? APN_BY_PROVIDER[nextProvider] || prev.simApn
                            : prev.simApn,
                      }));
                    }}
                    className="mt-1 py-1.5"
                  >
                    {['Airtel IoT', 'Jio', 'Vi', 'BSNL'].map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </WizardSelect>
                </div>

                <div>
                  <label htmlFor="wz-dev-apn" className="text-[11px] font-bold text-vt-ink">
                    Primary SIM APN
                  </label>
                  <input
                    id="wz-dev-apn"
                    autoComplete="off"
                    maxLength={40}
                    value={dev.simApn}
                    onChange={(e) => setDev({ ...dev, simApn: e.target.value.replace(/\s+/g, '').slice(0, 40) })}
                    placeholder={APN_BY_PROVIDER[dev.simProvider] || 'airteliot.com'}
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs text-vt-ink"
                  />
                </div>
              </div>

              {/* Secondary M2M SIM (Optional — Dual-SIM / AIS-140 eSIM Fallback Profile) */}
              <div className="grid grid-cols-1 gap-2.5 border-t border-vt-line/70 pt-2.5 sm:grid-cols-3">
                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="wz-dev-sim2" className="text-[11px] font-bold text-vt-ink">
                      Secondary SIM Number <span className="font-normal text-vt-muted">(Optional)</span>
                    </label>
                    {devSecSimTrim.length > 0 && (
                      <span
                        className={`font-mono text-[10px] font-bold ${
                          devSecSimMatchesPrimary || devSecSimInStock
                            ? 'text-red-600'
                            : devSecSimTrim.length >= 10 && devSecSimTrim.length <= 22
                              ? 'text-vt-green'
                              : 'text-amber-600'
                        }`}
                      >
                        {devSecSimTrim.length} digits
                      </span>
                    )}
                  </div>
                  <input
                    id="wz-dev-sim2"
                    name="vt_device_sim2"
                    autoComplete="off"
                    inputMode="numeric"
                    maxLength={22}
                    value={dev.secondarySimNumber}
                    onChange={(e) =>
                      setDev({ ...dev, secondarySimNumber: sanitizeDigitsInput(e.target.value, 22) })
                    }
                    placeholder="Fallback 10–22 digit SIM (optional)"
                    className={`vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs text-vt-ink ${
                      devSecSimMatchesPrimary || devSecSimInStock ? 'border-red-500' : ''
                    }`}
                  />
                  {devSecSimMatchesPrimary ? (
                    <p className="mt-0.5 text-[10px] font-bold text-red-600">Must differ from Primary SIM.</p>
                  ) : devSecSimInStock ? (
                    <p className="mt-0.5 text-[10px] font-bold text-red-600">Secondary SIM already exists in stock.</p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="wz-dev-provider2" className="text-[11px] font-bold text-vt-ink">
                    Secondary Provider
                  </label>
                  <WizardSelect
                    id="wz-dev-provider2"
                    value={dev.secondarySimProvider}
                    onChange={(e) => {
                      const nextProvider = e.target.value as typeof dev.secondarySimProvider;
                      const knownApns = new Set(Object.values(APN_BY_PROVIDER));
                      setDev((prev) => ({
                        ...prev,
                        secondarySimProvider: nextProvider,
                        secondarySimApn:
                          !prev.secondarySimApn.trim() || knownApns.has(prev.secondarySimApn.trim())
                            ? APN_BY_PROVIDER[nextProvider] || prev.secondarySimApn
                            : prev.secondarySimApn,
                      }));
                    }}
                    className="mt-1 py-1.5"
                  >
                    {['Airtel IoT', 'Jio', 'Vi', 'BSNL'].map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </WizardSelect>
                </div>

                <div>
                  <label htmlFor="wz-dev-apn2" className="text-[11px] font-bold text-vt-ink">
                    Secondary SIM APN
                  </label>
                  <input
                    id="wz-dev-apn2"
                    autoComplete="off"
                    maxLength={40}
                    value={dev.secondarySimApn}
                    onChange={(e) =>
                      setDev({ ...dev, secondarySimApn: e.target.value.replace(/\s+/g, '').slice(0, 40) })
                    }
                    placeholder={APN_BY_PROVIDER[dev.secondarySimProvider] || 'jionet'}
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs text-vt-ink"
                  />
                </div>
              </div>

              {dev.protocol === 'AIS140' ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-vt-orangeSoft px-3 py-2 text-xs font-bold text-[#9a4600] dark:text-[#ffb066]">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={dev.isAis140}
                        onChange={(e) => setDev({ ...dev, isAis140: e.target.checked })}
                        className="accent-[#f2790d]"
                      />
                      AIS-140 Certified Dual-IP Stream
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={dev.hasNavic}
                        onChange={(e) => setDev({ ...dev, hasNavic: e.target.checked })}
                        className="accent-[#f2790d]"
                      />
                      IRNSS / NavIC Enabled
                    </label>
                  </div>
                  <span className="text-[10px] font-semibold opacity-90">
                    Save to stock or Save &amp; Next to pair
                  </span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-vt-line bg-vt-card px-3 py-2 text-[11px] font-semibold text-vt-muted">
                  <span>
                    GT06 / Concox standard protocol — AIS-140 Dual-IP &amp; IRNSS/NavIC flags apply only to AIS-140 hardware.
                  </span>
                  <span className="font-mono text-[10px] font-bold text-vt-ink">TCP :5023</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* STEP 3: ADD VEHICLE (Auto-fills Transporter + Device from Save & Next, or works standalone!) */}
        {activeTab === 'VEHICLE' && (
          <div className="space-y-3">
            {/* Section 1: Transporter & GPS Hardware Source */}
            <div className="space-y-2.5 rounded-xl border border-vt-line bg-vt-surface2/70 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-vt-green">
                  <Cpu className="h-3.5 w-3.5" /> Transporter &amp; GPS Hardware Source
                </span>
                <div className="inline-flex rounded-full border border-vt-line bg-vt-card p-0.5 text-[10px] font-bold">
                  <button
                    type="button"
                    disabled={stockDevices.length === 0}
                    onClick={() => setVehicleDeviceMode('STOCK')}
                    className={`rounded-full px-2.5 py-0.5 transition ${
                      vehicleDeviceMode === 'STOCK' && stockDevices.length > 0
                        ? 'bg-vt-green text-white'
                        : 'text-vt-muted disabled:opacity-40'
                    }`}
                  >
                    Saved Stock ({stockDevices.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setVehicleDeviceMode('INLINE')}
                    className={`rounded-full px-2.5 py-0.5 transition ${
                      vehicleDeviceMode === 'INLINE' || stockDevices.length === 0
                        ? 'bg-vt-orange text-white'
                        : 'text-vt-muted'
                    }`}
                  >
                    Enter Inline
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="wz-veh-tenant" className="text-[11px] font-bold text-vt-ink">
                      Transporter / Account *
                    </label>
                    {carriedTransporter && carriedTransporter.id === effectiveTenantId && (
                      <span className="rounded-full bg-vt-greenSoft px-2 py-0.5 text-[9px] font-extrabold text-vt-green">
                        Auto-filled
                      </span>
                    )}
                  </div>
                  <WizardSelect
                    id="wz-veh-tenant"
                    value={effectiveTenantId}
                    onChange={(e) => setSelectedTenantId(e.target.value)}
                    className="mt-1 py-1.5"
                  >
                    {allTenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.type} · {t.city || 'India'} · {t.status})
                      </option>
                    ))}
                  </WizardSelect>
                  {effectiveTenant?.status === 'SUSPENDED' && (
                    <p className="mt-1 flex items-center gap-1 text-[10px] font-bold text-red-600">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      Suspended account — activate this transporter or choose an active one before saving.
                    </p>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="wz-veh-stock" className="text-[11px] font-bold text-vt-ink">
                      {vehicleDeviceMode === 'STOCK' && stockDevices.length > 0
                        ? 'Select Unassigned Stock Device *'
                        : 'Hardware Entry Mode'}
                    </label>
                    {stockLoadError && (
                      <button
                        type="button"
                        onClick={() => void fetchStockDevices()}
                        className="inline-flex items-center gap-1 text-[10px] font-bold text-red-600 underline"
                      >
                        <RefreshCw className="h-2.5 w-2.5" /> Retry stock
                      </button>
                    )}
                  </div>
                  {vehicleDeviceMode === 'STOCK' && stockDevices.length > 0 ? (
                    <WizardSelect
                      id="wz-veh-stock"
                      value={selectedStockDeviceId || stockDevices[0]?.id || ''}
                      onChange={(e) => setSelectedStockDeviceId(e.target.value)}
                      className="mt-1 py-1.5 font-mono"
                    >
                      {stockDevices.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.imei} · {d.protocol} · SIM1 {d.simNumber} ({tenantNameById.get(d.tenantId) || d.tenantId})
                        </option>
                      ))}
                    </WizardSelect>
                  ) : (
                    <div className="mt-1 flex items-center justify-between rounded-xl border border-vt-line bg-vt-card px-3 py-1.5 text-[11px] text-vt-muted">
                      <span>
                        {stockLoading
                          ? 'Checking saved stock...'
                          : 'Enter IMEI & SIM below (no stock visit needed)'}
                      </span>
                      <span className="shrink-0 rounded-full bg-vt-surface2 px-2 py-0.5 font-mono text-[10px] font-bold text-vt-ink">
                        TCP :{inlineDev.protocol === 'AIS140' ? '5170' : '5023'}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Compact Auto-Filled Device Details Preview when pairing a Saved Stock Device */}
              {activeStockDevice && (
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border border-emerald-200/80 bg-vt-card px-3 py-1.5 text-[11px] dark:border-emerald-900/60">
                    <span className="inline-flex items-center gap-1 font-bold text-vt-green">
                      <Cpu className="h-3.5 w-3.5" />
                      {carriedDevice?.id === activeStockDevice.id ? 'Auto-filled:' : 'Linked:'}
                    </span>
                    <span className="font-mono font-bold text-vt-ink">{activeStockDevice.imei}</span>
                    <span className="rounded bg-vt-surface2 px-1.5 py-0.5 font-mono text-[10px] font-bold text-vt-ink">
                      {activeStockDevice.protocol} :{activeStockDevice.protocol === 'AIS140' ? '5170' : '5023'}
                    </span>
                    <span className="text-vt-muted">· {activeStockDevice.deviceModel}</span>
                    <span className="text-vt-muted">
                      · SIM1: <b className="font-mono text-vt-ink">{activeStockDevice.simNumber}</b> ({activeStockDevice.simProvider} · {activeStockDevice.simApn})
                    </span>
                    {activeStockDevice.secondarySimNumber && (
                      <span className="text-vt-muted">
                        · SIM2: <b className="font-mono text-vt-ink">{activeStockDevice.secondarySimNumber}</b> ({activeStockDevice.secondarySimProvider || 'Fallback'})
                      </span>
                    )}
                    {activeStockDevice.vtsNumber && (
                      <span className="text-vt-muted">· VTS: {activeStockDevice.vtsNumber}</span>
                    )}
                    {activeStockDevice.iccid && (
                      <span className="text-vt-muted">· ICCID: {activeStockDevice.iccid}</span>
                    )}
                    <span className="text-vt-muted">· SOS: {activeStockDevice.sosCount}</span>
                    {activeStockDevice.isAis140 && (
                      <span className="rounded-full bg-vt-orangeSoft px-2 py-0.5 text-[9px] font-extrabold text-vt-orange">
                        AIS-140 {activeStockDevice.hasNavic ? '· NavIC' : ''}
                      </span>
                    )}
                  </div>
                  {activeStockDevice.tenantId !== effectiveTenantId && (
                    <p className="flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      Stock device belongs to <b>{tenantNameById.get(activeStockDevice.tenantId) || activeStockDevice.tenantId}</b> — pairing will transfer it to <b>{effectiveTenant?.name || effectiveTenantId}</b>.
                    </p>
                  )}
                </div>
              )}

              {(vehicleDeviceMode === 'INLINE' || stockDevices.length === 0) && (
                <div className="space-y-2 border-t border-vt-line/70 pt-2.5">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                    <div>
                      <div className="flex items-center justify-between">
                        <label htmlFor="wz-veh-imei" className="text-[11px] font-bold text-vt-ink">
                          IMEI (15 digits) *
                        </label>
                        <span
                          className={`font-mono text-[10px] font-bold ${
                            inlineImeiInStock
                              ? 'text-red-600'
                              : inlineImeiTrim.length === 15
                                ? 'text-vt-green'
                                : 'text-vt-muted'
                          }`}
                        >
                          {inlineImeiTrim.length}/15
                        </span>
                      </div>
                      <input
                        id="wz-veh-imei"
                        name="vt_veh_inline_imei"
                        autoComplete="off"
                        inputMode="numeric"
                        maxLength={15}
                        value={inlineDev.imei}
                        onChange={(e) =>
                          setInlineDev({ ...inlineDev, imei: e.target.value.replace(/\D/g, '').slice(0, 15) })
                        }
                        placeholder="860000000001234"
                        className={`vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs text-vt-ink ${
                          inlineImeiInStock ? 'border-red-500' : ''
                        }`}
                      />
                      {inlineImeiInStock ? (
                        <p className="mt-0.5 text-[10px] font-bold text-red-600">Already in stock — use Saved Stock.</p>
                      ) : inlineImeiTrim.length === 15 ? (
                        <p
                          className={`mt-0.5 text-[10px] font-semibold ${
                            /^0{15}$/.test(inlineImeiTrim)
                              ? 'text-red-600'
                              : inlineImeiLuhnOk
                                ? 'text-vt-green'
                                : 'text-amber-600'
                          }`}
                        >
                          {/^0{15}$/.test(inlineImeiTrim)
                            ? 'All-zero IMEI invalid'
                            : inlineImeiLuhnOk
                              ? 'Luhn valid ✓'
                              : 'Verify sticker Luhn'}
                        </p>
                      ) : null}
                    </div>
                    <div>
                      <label htmlFor="wz-veh-proto" className="text-[11px] font-bold text-vt-ink">
                        Protocol *
                      </label>
                      <WizardSelect
                        id="wz-veh-proto"
                        value={inlineDev.protocol}
                        onChange={(e) => {
                          const proto = e.target.value as 'AIS140' | 'GT06';
                          setInlineDev({
                            ...inlineDev,
                            protocol: proto,
                            isAis140: proto === 'AIS140',
                            hasNavic: proto === 'AIS140',
                          });
                        }}
                        className="mt-1 py-1.5"
                      >
                        <option value="AIS140">AIS-140 (:5170)</option>
                        <option value="GT06">GT06 (:5023)</option>
                        <option value="TELTONIKA">Teltonika (:8501)</option>
                        <option value="TK103">TK103 (:8787)</option>
                      </WizardSelect>
                    </div>
                    <div>
                      <div className="flex items-center justify-between">
                        <label htmlFor="wz-veh-sim1" className="text-[11px] font-bold text-vt-ink">
                          Primary SIM *
                        </label>
                        {inlineSimTrim.length > 0 && (
                          <span
                            className={`font-mono text-[10px] font-bold ${
                              inlineSimInStock
                                ? 'text-red-600'
                                : inlineSimTrim.length >= 10 && inlineSimTrim.length <= 22
                                  ? 'text-vt-green'
                                  : 'text-amber-600'
                            }`}
                          >
                            {inlineSimTrim.length}d
                          </span>
                        )}
                      </div>
                      <input
                        id="wz-veh-sim1"
                        autoComplete="off"
                        inputMode="numeric"
                        maxLength={22}
                        value={inlineDev.simNumber}
                        onChange={(e) =>
                          setInlineDev({ ...inlineDev, simNumber: sanitizeDigitsInput(e.target.value, 22) })
                        }
                        placeholder="10–22 digits"
                        className={`vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs text-vt-ink ${
                          inlineSimInStock ? 'border-red-500' : ''
                        }`}
                      />
                      {inlineSimInStock && (
                        <p className="mt-0.5 text-[10px] font-bold text-red-600">SIM already used in stock.</p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="wz-veh-prov1" className="text-[11px] font-bold text-vt-ink">
                        Provider
                      </label>
                      <WizardSelect
                        id="wz-veh-prov1"
                        value={inlineDev.simProvider}
                        onChange={(e) => {
                          const nextProvider = e.target.value as typeof inlineDev.simProvider;
                          const knownApns = new Set(Object.values(APN_BY_PROVIDER));
                          setInlineDev((prev) => ({
                            ...prev,
                            simProvider: nextProvider,
                            simApn:
                              !prev.simApn.trim() || knownApns.has(prev.simApn.trim())
                                ? APN_BY_PROVIDER[nextProvider] || prev.simApn
                                : prev.simApn,
                          }));
                        }}
                        className="mt-1 py-1.5"
                      >
                        {['Airtel IoT', 'Jio', 'Vi', 'BSNL'].map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </WizardSelect>
                    </div>
                    <div>
                      <label htmlFor="wz-veh-apn1" className="text-[11px] font-bold text-vt-ink">
                        Primary APN
                      </label>
                      <input
                        id="wz-veh-apn1"
                        autoComplete="off"
                        maxLength={40}
                        value={inlineDev.simApn}
                        onChange={(e) =>
                          setInlineDev({ ...inlineDev, simApn: e.target.value.replace(/\s+/g, '').slice(0, 40) })
                        }
                        placeholder={APN_BY_PROVIDER[inlineDev.simProvider] || 'airteliot.com'}
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs text-vt-ink"
                      />
                    </div>
                  </div>

                  {/* Secondary SIM Row (Inline Mode) */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <div>
                      <div className="flex items-center justify-between">
                        <label htmlFor="wz-veh-sim2" className="text-[11px] font-bold text-vt-ink">
                          Secondary SIM <span className="font-normal text-vt-muted">(Optional)</span>
                        </label>
                        {inlineSecSimTrim.length > 0 && (
                          <span
                            className={`font-mono text-[10px] font-bold ${
                              inlineSecSimMatchesPrimary || inlineSecSimInStock
                                ? 'text-red-600'
                                : inlineSecSimTrim.length >= 10 && inlineSecSimTrim.length <= 22
                                  ? 'text-vt-green'
                                  : 'text-amber-600'
                            }`}
                          >
                            {inlineSecSimTrim.length}d
                          </span>
                        )}
                      </div>
                      <input
                        id="wz-veh-sim2"
                        autoComplete="off"
                        inputMode="numeric"
                        maxLength={22}
                        value={inlineDev.secondarySimNumber}
                        onChange={(e) =>
                          setInlineDev({
                            ...inlineDev,
                            secondarySimNumber: sanitizeDigitsInput(e.target.value, 22),
                          })
                        }
                        placeholder="Optional fallback SIM"
                        className={`vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs text-vt-ink ${
                          inlineSecSimMatchesPrimary || inlineSecSimInStock ? 'border-red-500' : ''
                        }`}
                      />
                      {inlineSecSimMatchesPrimary ? (
                        <p className="mt-0.5 text-[10px] font-bold text-red-600">Must differ from Primary SIM.</p>
                      ) : inlineSecSimInStock ? (
                        <p className="mt-0.5 text-[10px] font-bold text-red-600">Already assigned in stock.</p>
                      ) : null}
                    </div>
                    <div>
                      <label htmlFor="wz-veh-prov2" className="text-[11px] font-bold text-vt-ink">
                        Secondary Provider
                      </label>
                      <WizardSelect
                        id="wz-veh-prov2"
                        value={inlineDev.secondarySimProvider}
                        onChange={(e) => {
                          const nextProvider = e.target.value as typeof inlineDev.secondarySimProvider;
                          const knownApns = new Set(Object.values(APN_BY_PROVIDER));
                          setInlineDev((prev) => ({
                            ...prev,
                            secondarySimProvider: nextProvider,
                            secondarySimApn:
                              !prev.secondarySimApn.trim() || knownApns.has(prev.secondarySimApn.trim())
                                ? APN_BY_PROVIDER[nextProvider] || prev.secondarySimApn
                                : prev.secondarySimApn,
                          }));
                        }}
                        className="mt-1 py-1.5"
                      >
                        {['Airtel IoT', 'Jio', 'Vi', 'BSNL'].map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </WizardSelect>
                    </div>
                    <div>
                      <label htmlFor="wz-veh-apn2" className="text-[11px] font-bold text-vt-ink">
                        Secondary APN
                      </label>
                      <input
                        id="wz-veh-apn2"
                        autoComplete="off"
                        maxLength={40}
                        value={inlineDev.secondarySimApn}
                        onChange={(e) =>
                          setInlineDev({
                            ...inlineDev,
                            secondarySimApn: e.target.value.replace(/\s+/g, '').slice(0, 40),
                          })
                        }
                        placeholder={APN_BY_PROVIDER[inlineDev.secondarySimProvider] || 'jionet'}
                        className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs text-vt-ink"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Section 2: Vehicle Identity & Driver Assignment */}
            <div className="space-y-2.5 rounded-xl border border-vt-line bg-vt-surface2/70 p-3">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-vt-green">
                <Truck className="h-3.5 w-3.5" /> Vehicle Identity &amp; Driver Assignment
              </span>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="wz-veh-reg" className="text-[11px] font-bold text-vt-ink">
                      Vehicle Registration # *
                    </label>
                    {vehRegTrim.length > 0 && (
                      <span className={`text-[10px] font-bold ${vehRegValid ? 'text-vt-green' : 'text-amber-600'}`}>
                        {vehRegValid ? 'Valid ✓' : 'Check format'}
                      </span>
                    )}
                  </div>
                  <input
                    id="wz-veh-reg"
                    autoComplete="off"
                    maxLength={20}
                    value={veh.regNumber}
                    onChange={(e) => {
                      const nextReg = e.target.value.toUpperCase();
                      const autoRto = suggestRtoFromReg(nextReg);
                      setVeh((prev) => ({
                        ...prev,
                        regNumber: nextReg,
                        rtoCode: !rtoTouched ? autoRto : prev.rtoCode,
                      }));
                    }}
                    placeholder="RJ14 VT 9999"
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs font-semibold uppercase text-vt-ink placeholder:font-normal placeholder:normal-case"
                  />
                </div>
                <div>
                  <label htmlFor="wz-veh-alias" className="text-[11px] font-bold text-vt-ink">
                    Display Alias / Nickname
                  </label>
                  <input
                    id="wz-veh-alias"
                    autoComplete="off"
                    maxLength={60}
                    value={veh.alias}
                    onChange={(e) => setVeh({ ...veh, alias: e.target.value })}
                    placeholder="NH-48 Container 09"
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                  />
                </div>
                <div>
                  <label htmlFor="wz-veh-cat" className="text-[11px] font-bold text-vt-ink">
                    Vehicle Category *
                  </label>
                  <WizardSelect
                    id="wz-veh-cat"
                    value={veh.category}
                    onChange={(e) => {
                      const nextCat = e.target.value;
                      setVeh((prev) => ({
                        ...prev,
                        category: nextCat,
                        fuelCapacity: nextCat === 'EV' ? '0' : prev.fuelCapacity,
                      }));
                    }}
                    className="mt-1 py-1.5"
                  >
                    {['TRUCK', 'CAR', 'BIKE', 'BUS', 'SCHOOL_BUS', 'EV', 'CAB', 'TEMP_VAN'].map((c) => (
                      <option key={c} value={c}>
                        {c.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </WizardSelect>
                </div>
                <div>
                  <label htmlFor="wz-veh-group" className="text-[11px] font-bold text-vt-ink">
                    Group / Fleet Name
                  </label>
                  <input
                    id="wz-veh-group"
                    autoComplete="off"
                    maxLength={40}
                    value={veh.groupName}
                    onChange={(e) => setVeh({ ...veh, groupName: e.target.value })}
                    placeholder="North Highway"
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                  />
                </div>
                <div>
                  <label htmlFor="wz-veh-drv-name" className="text-[11px] font-bold text-vt-ink">
                    Driver Name <span className="font-normal text-vt-muted">(Optional)</span>
                  </label>
                  <input
                    id="wz-veh-drv-name"
                    autoComplete="off"
                    maxLength={60}
                    value={veh.driverName}
                    onChange={(e) => setVeh({ ...veh, driverName: e.target.value })}
                    placeholder="Optional"
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="wz-veh-drv-phone" className="text-[11px] font-bold text-vt-ink">
                      Driver Phone <span className="font-normal text-vt-muted">(Optional)</span>
                    </label>
                    {veh.driverPhone.trim().length > 0 && (
                      <span
                        className={`font-mono text-[10px] font-bold ${
                          isValidIndianPhone(veh.driverPhone) ? 'text-vt-green' : 'text-amber-600'
                        }`}
                      >
                        {veh.driverPhone.length}/10
                      </span>
                    )}
                  </div>
                  <input
                    id="wz-veh-drv-phone"
                    autoComplete="off"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={veh.driverPhone}
                    onChange={(e) => setVeh({ ...veh, driverPhone: sanitizePhoneInput(e.target.value) })}
                    placeholder="10-digit mobile (optional)"
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                  />
                </div>
              </div>
            </div>

            {/* Section 3: Specifications, Compliance & Plan */}
            <div className="space-y-2.5 rounded-xl border border-vt-line bg-vt-surface2/70 p-3">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-vt-green">
                <Gauge className="h-3.5 w-3.5" /> Specifications, Compliance &amp; Plan
              </span>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label htmlFor="wz-veh-odo" className="text-[11px] font-bold text-vt-ink">
                    Initial Odometer (km)
                  </label>
                  <input
                    id="wz-veh-odo"
                    type="number"
                    min={0}
                    max={2000000}
                    step="0.1"
                    value={veh.odometerKm}
                    onChange={(e) => setVeh({ ...veh, odometerKm: e.target.value })}
                    placeholder="0"
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                  />
                </div>
                {veh.category !== 'EV' ? (
                  <div>
                    <label htmlFor="wz-veh-fuel" className="text-[11px] font-bold text-vt-ink">
                      Fuel Tank Capacity (L)
                    </label>
                    <input
                      id="wz-veh-fuel"
                      type="number"
                      min={0}
                      max={5000}
                      value={veh.fuelCapacity}
                      onChange={(e) => setVeh({ ...veh, fuelCapacity: e.target.value })}
                      placeholder="e.g. 120"
                      className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                    />
                  </div>
                ) : (
                  <div className="flex items-end">
                    <div className="w-full rounded-xl border border-emerald-200 bg-vt-greenSoft/60 px-3 py-1.5 text-[11px] font-bold text-vt-green dark:border-emerald-900">
                      EV mode · Fuel tank forced to 0 L
                    </div>
                  </div>
                )}
                <div>
                  <label htmlFor="wz-veh-speed" className="text-[11px] font-bold text-vt-ink">
                    Overspeed Limit (km/h)
                  </label>
                  <input
                    id="wz-veh-speed"
                    type="number"
                    min={20}
                    max={200}
                    value={veh.overspeedLimit}
                    onChange={(e) => setVeh({ ...veh, overspeedLimit: e.target.value })}
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 text-xs text-vt-ink"
                  />
                </div>
                <div>
                  <label htmlFor="wz-veh-rto" className="text-[11px] font-bold text-vt-ink">
                    RTO Code <span className="font-normal text-vt-muted">(AA-00)</span>
                  </label>
                  <input
                    id="wz-veh-rto"
                    autoComplete="off"
                    maxLength={5}
                    value={veh.rtoCode}
                    onChange={(e) => {
                      setRtoTouched(e.target.value.trim().length > 0);
                      setVeh({
                        ...veh,
                        rtoCode: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 5),
                      });
                    }}
                    placeholder="e.g. RJ-14"
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs uppercase text-vt-ink placeholder:normal-case"
                  />
                </div>

                <div>
                  <label htmlFor="wz-veh-chassis" className="text-[11px] font-bold text-vt-ink">
                    Chassis Number <span className="font-normal text-vt-muted">(Optional)</span>
                  </label>
                  <input
                    id="wz-veh-chassis"
                    autoComplete="off"
                    maxLength={40}
                    value={veh.chassisNumber}
                    onChange={(e) =>
                      setVeh({
                        ...veh,
                        chassisNumber: e.target.value.toUpperCase().replace(/[^A-Z0-9\-/]/g, '').slice(0, 40),
                      })
                    }
                    placeholder="Optional"
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs uppercase text-vt-ink placeholder:normal-case"
                  />
                </div>
                <div>
                  <label htmlFor="wz-veh-engine" className="text-[11px] font-bold text-vt-ink">
                    Engine Number <span className="font-normal text-vt-muted">(Optional)</span>
                  </label>
                  <input
                    id="wz-veh-engine"
                    autoComplete="off"
                    maxLength={40}
                    value={veh.engineNumber}
                    onChange={(e) =>
                      setVeh({
                        ...veh,
                        engineNumber: e.target.value.toUpperCase().replace(/[^A-Z0-9\-/]/g, '').slice(0, 40),
                      })
                    }
                    placeholder="Optional"
                    className="vt-pill-input mt-1 w-full bg-vt-card px-3 py-1.5 font-mono text-xs uppercase text-vt-ink placeholder:normal-case"
                  />
                </div>
                <div>
                  <label htmlFor="wz-veh-term" className="text-[11px] font-bold text-vt-ink">
                    Plan Term
                  </label>
                  <WizardSelect
                    id="wz-veh-term"
                    value={veh.planTerm}
                    onChange={(e) => {
                      const nextTerm = e.target.value as typeof veh.planTerm;
                      setVeh((prev) => ({
                        ...prev,
                        planTerm: nextTerm,
                        planExpiry: dateKeyIst(PLAN_TERM_DAYS[nextTerm] || 365),
                      }));
                    }}
                    className="mt-1 py-1.5"
                  >
                    <option value="MONTHLY">Monthly (+30d)</option>
                    <option value="QUARTERLY">Quarterly (+90d)</option>
                    <option value="HALF_YEARLY">Half-Yearly (+182d)</option>
                    <option value="YEARLY">Yearly (+365d)</option>
                  </WizardSelect>
                </div>
                <div>
                  <label htmlFor="wz-veh-expiry" className="text-[11px] font-bold text-vt-ink">
                    Plan Expiry
                  </label>
                  <input
                    id="wz-veh-expiry"
                    type="date"
                    value={veh.planExpiry}
                    onChange={(e) => setVeh({ ...veh, planExpiry: e.target.value })}
                    className={`vt-pill-input mt-1 w-full bg-vt-card px-2.5 py-1.5 text-xs text-vt-ink ${
                      vehPlanInPast ? 'border-amber-500' : ''
                    }`}
                  />
                  {vehPlanInPast && (
                    <p className="mt-0.5 text-[10px] font-bold text-amber-600">Past date — scheduler marks EXPIRED.</p>
                  )}
                </div>
              </div>

              <p className="rounded-lg border border-vt-line bg-vt-card px-3 py-1.5 text-[11px] text-vt-muted">
                Status starts honestly as <b>NO_DATA</b> (awaiting first GPS fix) and switches to live <b>MOVING / IDLE / PARKED</b> on the first valid packet. Per-vehicle overspeed limit powers live <b>overspeedKm</b> calculation.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Pinned Error + Footer Bar (Independent Save + Save & Next on every tab!) */}
      <div className="shrink-0 space-y-2.5 border-t border-vt-line pt-3">
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-vt-muted">
            Step {tabIndex + 1} of {WIZARD_TABS.length} · Independent or Sequential Onboarding
          </span>

          <div className="flex flex-wrap items-center gap-2">
            {tabIndex > 0 && (
              <button
                type="button"
                onClick={() => switchTab(WIZARD_TABS[tabIndex - 1].key)}
                className="rounded-lg border border-vt-line bg-vt-surface2 px-4 py-2 text-xs font-bold text-vt-ink hover:border-vt-green"
              >
                Back
              </button>
            )}
            <button
              type="button"
              onClick={handleResetCurrentTab}
              className="rounded-lg bg-slate-600 px-4 py-2 text-xs font-bold text-white hover:bg-slate-700"
            >
              Reset
            </button>

            {activeTab === 'TRANSPORTER' && (
              <>
                {transporterMode === 'NEW' && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveTransporter(false)}
                    className="rounded-lg border border-vt-green bg-vt-greenSoft px-4 py-2 text-xs font-bold text-vt-green hover:bg-vt-green hover:text-white disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Save'}
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  title="Save transporter and auto-fill into Add Device and Add Vehicle"
                  className="rounded-lg bg-vt-green px-5 py-2 text-xs font-bold text-white hover:bg-vt-green2 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save & Next'}
                </button>
              </>
            )}

            {activeTab === 'DEVICE' && (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveDevice(false)}
                  className="rounded-lg border border-vt-green bg-vt-greenSoft px-4 py-2 text-xs font-bold text-vt-green hover:bg-vt-green hover:text-white disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save'}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  title="Save device and auto-fill into Add Vehicle"
                  className="rounded-lg bg-vt-green px-5 py-2 text-xs font-bold text-white hover:bg-vt-green2 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save & Next'}
                </button>
              </>
            )}

            {activeTab === 'VEHICLE' && (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveVehicle(false)}
                  className="rounded-lg border border-vt-green bg-vt-greenSoft px-4 py-2 text-xs font-bold text-vt-green hover:bg-vt-green hover:text-white disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save & Close'}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  title="Save vehicle and stay on Add Vehicle to add another"
                  className="rounded-lg bg-vt-green px-5 py-2 text-xs font-bold text-white hover:bg-vt-green2 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save & Next'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}
