'use client';

import { useState } from 'react';
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import type { Invoice, Tenant, Vehicle } from '@/lib/types';
import { formatInr } from '@/lib/format';
import { apiFetch } from '@/lib/api';
import {
  isValidEmail,
  isValidIndianPhone,
  isValidIndianReg,
  isValidSimNumber,
  sanitizeDigitsInput,
  sanitizePhoneInput,
} from '@/lib/validation';

const WIZARD_TABS = [
  { key: 'TRANSPORTER', label: 'Add Transporter' },
  { key: 'ACCESS', label: 'Transporter Access Manage' },
  { key: 'DEVICE', label: 'Add Device' },
  { key: 'SENSOR', label: 'Add Sensor Details' },
  { key: 'VEHICLE', label: 'Add Vehicle' },
  { key: 'PAYMENT', label: 'Payment Details (Optional)' },
  { key: 'CUSTOM', label: 'Custom Fields (Optional)' },
] as const;

type WizardTabKey = (typeof WIZARD_TABS)[number]['key'];

const AUTHORITY_OPTIONS = [
  { key: 'USER_VEHICLE_LOCK_AUTHORITY', label: 'Vehicle Immobilizer / Lock', desc: 'Allow safe engine cut/restore (<5 km/h)' },
  { key: 'PARKED_SCHEDULAR_AUTHORITY', label: 'Safe Parking Scheduler', desc: 'Auto-arm safe parking schedule' },
  { key: 'WEB_NOTIFICATIONS_AUTHORITY', label: 'Web & Push Alerts', desc: 'Receive live browser/APK notifications' },
  { key: 'KML_UPLOAD_AUTHORITY', label: 'KML Geofence Upload', desc: 'Import polygon zones from KML files' },
  { key: 'AIS140_CERT_AUTHORITY', label: 'AIS-140 Fitment Certificates', desc: 'Generate 3-copy NavIC VLTD certs' },
  { key: 'COIN_BANKING_AUTHORITY', label: 'Coin Banking Transfers', desc: 'Allocate credits to sub-dealers/clients' },
  { key: 'CLIENT_THEME_CHANGE_AUTHORITY', label: 'White-Label Theme', desc: 'Customize brand name, colors & domain' },
  { key: 'SUPPORT_BILLING_AUTHORITY', label: 'Billing & Announcements', desc: 'View launch preflight & manage broadcasts' },
  { key: 'SMS_AUTHORITY', label: 'SMS Alert Channel', desc: 'Enable MSG91 SMS notifications' },
  { key: 'WHATSAPP_AUTHORITY', label: 'WhatsApp Alert Channel', desc: 'Enable WhatsApp Business notifications' },
] as const;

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

interface VehicleAddWizardProps {
  tenants: Tenant[];
  callerAuthorities?: string[];
  onVehicleCreated: (v: Vehicle) => void;
  onTenantCreated?: (t: Tenant) => void;
  onInvoiceCreated?: (inv: Invoice) => void;
  onClose: () => void;
  showToast?: (msg: string) => void;
}

export default function VehicleAddWizard({
  tenants,
  callerAuthorities = [],
  onVehicleCreated,
  onTenantCreated,
  onInvoiceCreated,
  onClose,
  showToast,
}: VehicleAddWizardProps) {
  const [activeTab, setActiveTab] = useState<WizardTabKey>('TRANSPORTER');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Tab 1: Add Transporter (Create New OR Use Existing)
  const [transporterMode, setTransporterMode] = useState<'NEW' | 'EXISTING'>(tenants.length > 0 ? 'EXISTING' : 'NEW');
  const [selectedTenantId, setSelectedTenantId] = useState(tenants[0]?.id || '');
  const [createdTenantId, setCreatedTenantId] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);

  const initialTransporter = {
    username: '',
    password: '',
    confirmPassword: '',
    companyName: '',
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

  // Tab 2: Transporter Access Manage
  const isRoot = callerAuthorities.includes('ALL_AUTHORITIES');
  const canGrant = (auth: string) => isRoot || callerAuthorities.length === 0 || callerAuthorities.includes(auth);
  const [authorities, setAuthorities] = useState<string[]>([
    'USER_VEHICLE_LOCK_AUTHORITY',
    'PARKED_SCHEDULAR_AUTHORITY',
    'WEB_NOTIFICATIONS_AUTHORITY',
  ]);

  // Tab 3: Add Device (AIS-140 / GT06 strictly)
  const initialDevice = {
    imei: '',
    protocol: 'AIS140' as 'AIS140' | 'GT06',
    deviceModel: 'VandeTrack VT-140 (AIS-140)',
    vtsNumber: '',
    iccid: '',
    simNumber: '',
    simProvider: 'Airtel IoT',
    simApn: 'airteliot.com',
    isAis140: true,
    hasNavic: true,
    sosCount: '2',
  };
  const [dev, setDev] = useState(initialDevice);

  // Tab 4: Add Sensor Details
  const initialSensor = {
    fuelCapacity: '',
    fuelProbe: false,
    tempSensor: false,
    tempMinC: '2',
    tempMaxC: '8',
    evBms: false,
    secondaryEngine: false,
    acSensor: false,
    doorSensor: false,
    ignitionPolarity: 'ACTIVE_HIGH',
  };
  const [sen, setSen] = useState(initialSensor);

  // Tab 5: Add Vehicle
  const initialVehicle = {
    regNumber: '',
    alias: '',
    category: 'TRUCK',
    groupName: 'General',
    driverName: '',
    driverPhone: '',
    odometerKm: '',
    overspeedLimit: '80',
    chassisNumber: '',
    engineNumber: '',
    rtoCode: '',
    planTerm: 'YEARLY' as 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY',
    planExpiry: dateKeyIst(365),
  };
  const [veh, setVeh] = useState(initialVehicle);

  // Tab 6: Payment Details (Optional)
  const initialPayment = {
    amountInr: '',
    gstPct: '18',
    paymentMode: 'PENDING' as 'PENDING' | 'RAZORPAY_UPI' | 'CARD' | 'NEFT' | 'CASH_TECH',
    status: 'PENDING' as 'PENDING' | 'PAID' | 'PARTIAL',
    targetRef: 'Vehicle Registration & Annual Tracking Plan',
    paymentRef: '',
    dueDate: dateKeyIst(7),
  };
  const [pay, setPay] = useState(initialPayment);

  // Tab 7: Custom Fields (Optional)
  const [customFields, setCustomFields] = useState<{ key: string; value: string }[]>([
    { key: '', value: '' },
  ]);

  const tabIndex = WIZARD_TABS.findIndex((t) => t.key === activeTab);

  const handleResetCurrentTab = () => {
    setError('');
    if (activeTab === 'TRANSPORTER') setTr(initialTransporter);
    if (activeTab === 'ACCESS')
      setAuthorities(['USER_VEHICLE_LOCK_AUTHORITY', 'PARKED_SCHEDULAR_AUTHORITY', 'WEB_NOTIFICATIONS_AUTHORITY']);
    if (activeTab === 'DEVICE') setDev(initialDevice);
    if (activeTab === 'SENSOR') setSen(initialSensor);
    if (activeTab === 'VEHICLE') setVeh(initialVehicle);
    if (activeTab === 'PAYMENT') setPay(initialPayment);
    if (activeTab === 'CUSTOM') setCustomFields([{ key: '', value: '' }]);
  };

  const handleSkipNext = () => {
    setError('');
    if (tabIndex < WIZARD_TABS.length - 1) setActiveTab(WIZARD_TABS[tabIndex + 1].key);
  };

  const handleSaveAll = async () => {
    setError('');

    // Validate New Transporter fields if creating new
    let targetTenantId = createdTenantId || (transporterMode === 'EXISTING' ? selectedTenantId || tenants[0]?.id || '' : '');
    let targetTenantName = tenants.find((t) => t.id === targetTenantId)?.name || 'VandeTrack Client';

    if (transporterMode === 'NEW' && !createdTenantId) {
      if (!/^[A-Za-z0-9_\-*@]{3,60}$/.test(tr.username.trim())) {
        setActiveTab('TRANSPORTER');
        setError('Transporter Username must be 3–60 chars using [A-z, 0-9, _, -, *, @].');
        return;
      }
      if (tr.password.length < 8) {
        setActiveTab('TRANSPORTER');
        setError('Transporter Password must be at least 8 characters.');
        return;
      }
      if (tr.password !== tr.confirmPassword) {
        setActiveTab('TRANSPORTER');
        setError('Transporter Password and Confirm Password do not match.');
        return;
      }
      if (tr.companyName.trim().length < 2) {
        setActiveTab('TRANSPORTER');
        setError('Company Name is required in Add Transporter.');
        return;
      }
      if (tr.email.trim() && !isValidEmail(tr.email)) {
        setActiveTab('TRANSPORTER');
        setError('Enter a valid Email address in Add Transporter.');
        return;
      }
      if (tr.phone.trim() && !isValidIndianPhone(tr.phone)) {
        setActiveTab('TRANSPORTER');
        setError('Transporter Phone must be a valid 10-digit Indian mobile number (starting with 6–9).');
        return;
      }
      if (tr.subscriptionDueDate < tr.subscriptionStartDate) {
        setActiveTab('TRANSPORTER');
        setError('Subscription Due Date cannot be earlier than Start Date.');
        return;
      }
    }

    // Validate Device
    if (!/^\d{15}$/.test(dev.imei.trim())) {
      setActiveTab('DEVICE');
      setError('Enter a valid 15-digit numeric IMEI in Add Device.');
      return;
    }
    if (!isValidSimNumber(dev.simNumber)) {
      setActiveTab('DEVICE');
      setError('Enter a valid M2M SIM Number (10–22 digits only, no letters) in Add Device.');
      return;
    }

    // Validate Vehicle
    if (!isValidIndianReg(veh.regNumber)) {
      setActiveTab('VEHICLE');
      setError('Enter a valid Indian Vehicle Registration Number (e.g. RJ14 VT 9999) in Add Vehicle.');
      return;
    }
    if (veh.driverPhone.trim() && !isValidIndianPhone(veh.driverPhone)) {
      setActiveTab('VEHICLE');
      setError('Driver Phone must be a valid 10-digit Indian mobile number (starting with 6–9).');
      return;
    }

    setSaving(true);
    try {
      // Step 1: Create new Transporter if needed
      if (transporterMode === 'NEW' && !createdTenantId) {
        const res = await apiFetch<{ tenant: Tenant }>('/api/tenants', {
          method: 'POST',
          body: JSON.stringify({
            username: tr.username.trim(),
            password: tr.password,
            companyName: tr.companyName.trim(),
            type: tr.type,
            timezone: tr.timezone,
            inactiveTimeHours: Number(tr.inactiveTimeHours || 12),
            defaultLanguage: tr.defaultLanguage,
            contactName: tr.contactName.trim() || undefined,
            email: tr.email.trim() || undefined,
            phone: tr.phone.trim() || undefined,
            address: tr.address.trim() || undefined,
            city: tr.city.trim() || undefined,
            state: tr.state.trim() || undefined,
            subscriptionStartDate: tr.subscriptionStartDate,
            subscriptionDueDate: tr.subscriptionDueDate,
            subscriptionExtendDate: tr.subscriptionExtendDate || undefined,
            subscriptionExpiryCount: Number(tr.subscriptionExpiryCount || 10),
            nearestPoiRadiusM: tr.nearestPoiRadiusKm ? Math.round(Number(tr.nearestPoiRadiusKm) * 1000) : 500,
            minAddressDistanceM: tr.minAddressDistanceKm ? Math.round(Number(tr.minAddressDistanceKm) * 1000) : 50,
            dataRestrictionDays: tr.dataRestrictionDays ? Math.round(Number(tr.dataRestrictionDays)) : 180,
            active: tr.active,
            overwriteSubscriptionForAll: tr.overwriteSubscriptionForAll,
            inactiveAfterExpiry: tr.inactiveAfterExpiry,
            authorities,
          }),
        });
        targetTenantId = res.tenant.id;
        targetTenantName = res.tenant.name;
        setCreatedTenantId(res.tenant.id);
        setSelectedTenantId(res.tenant.id);
        setTransporterMode('EXISTING');
        onTenantCreated?.(res.tenant);
      }

      // Build clean attributes dictionary from Device/Sensor/Vehicle/Custom Fields
      const attributes: Record<string, string> = {};
      if (dev.iccid.trim()) attributes.iccid = dev.iccid.trim();
      if (dev.sosCount) attributes.sosCount = dev.sosCount;
      if (sen.fuelProbe) attributes.fuelProbe = 'enabled';
      if (sen.tempSensor) {
        attributes.tempSensor = 'enabled';
        attributes.tempRangeC = `${sen.tempMinC}-${sen.tempMaxC}`;
      }
      if (sen.evBms) attributes.evBms = 'enabled';
      if (sen.secondaryEngine) attributes.secondaryEngine = 'enabled';
      if (sen.acSensor) attributes.acSensor = 'enabled';
      if (sen.doorSensor) attributes.doorSensor = 'enabled';
      attributes.ignitionPolarity = sen.ignitionPolarity;
      if (veh.overspeedLimit) attributes.overspeedLimitKmph = veh.overspeedLimit;
      if (veh.chassisNumber.trim()) attributes.chassisNumber = veh.chassisNumber.trim().toUpperCase();
      if (veh.engineNumber.trim()) attributes.engineNumber = veh.engineNumber.trim().toUpperCase();
      if (veh.rtoCode.trim()) attributes.rtoCode = veh.rtoCode.trim().toUpperCase();
      if (pay.paymentRef.trim()) attributes.paymentRef = pay.paymentRef.trim();
      for (const cf of customFields) {
        const k = cf.key.trim();
        const v = cf.value.trim();
        if (k && v) attributes[k] = v;
      }

      // Step 2: Register Vehicle & GPS Device
      const createdVehicle = await apiFetch<Vehicle>('/api/vehicles', {
        method: 'POST',
        body: JSON.stringify({
          tenantId: targetTenantId || undefined,
          regNumber: veh.regNumber.trim().toUpperCase(),
          alias: veh.alias.trim() || veh.regNumber.trim().toUpperCase(),
          category: veh.category,
          groupName: veh.groupName.trim() || 'General',
          imei: dev.imei.trim(),
          vtsNumber: dev.vtsNumber.trim() || undefined,
          protocol: dev.protocol,
          deviceModel: dev.deviceModel.trim() || undefined,
          isAis140: dev.isAis140,
          hasNavic: dev.hasNavic,
          simNumber: dev.simNumber.trim(),
          simProvider: dev.simProvider,
          simApn: dev.simApn.trim() || 'airteliot.com',
          driverName: veh.driverName.trim() || undefined,
          driverPhone: veh.driverPhone.trim() || undefined,
          odometerKm: veh.odometerKm ? Number(veh.odometerKm) : 0,
          fuelCapacity: sen.fuelCapacity ? Number(sen.fuelCapacity) : 0,
          planTerm: veh.planTerm,
          planExpiry: veh.planExpiry || undefined,
          attributes,
        }),
      });
      onVehicleCreated(createdVehicle);

      // Step 3: Optional GST Invoice
      const payAmt = Number(pay.amountInr);
      if (pay.amountInr.trim() !== '' && Number.isFinite(payAmt) && payAmt > 0) {
        try {
          const inv = await apiFetch<Invoice>('/api/invoices', {
            method: 'POST',
            body: JSON.stringify({
              tenantId: targetTenantId || undefined,
              tenantName: targetTenantName,
              targetType: 'VEHICLE',
              targetRef: `${createdVehicle.regNumber} · ${pay.targetRef.trim() || 'Tracking Subscription'}`,
              subtotalInr: payAmt,
              gstPct: Number(pay.gstPct || 18),
              paymentMode: pay.status === 'PENDING' ? 'PENDING' : pay.paymentMode,
              status: pay.status,
              dueDate: pay.dueDate || undefined,
            }),
          });
          onInvoiceCreated?.(inv);
        } catch (invErr) {
          showToast?.(
            `Vehicle saved, but invoice failed: ${invErr instanceof Error ? invErr.message : 'check Billing tab'}`
          );
          onClose();
          return;
        }
      }

      showToast?.(`Saved ${createdVehicle.regNumber} (${createdVehicle.protocol})`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save vehicle.');
    } finally {
      setSaving(false);
    }
  };

  const subtotal = Number(pay.amountInr || 0);
  const gstPctNum = Number(pay.gstPct || 18);
  const grandTotal = subtotal > 0 ? subtotal * (1 + gstPctNum / 100) : 0;

  return (
    <div className="space-y-4">
      {/* 7-Tab Horizontal Strip (TrackoBit workflow in VandeTrack Emerald + Saffron theme) */}
      <div className="no-scrollbar flex overflow-x-auto border-b border-vt-line">
        {WIZARD_TABS.map((t) => {
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setActiveTab(t.key);
                setError('');
              }}
              className={`shrink-0 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-xs font-bold transition ${
                active
                  ? 'border-vt-green bg-vt-greenSoft/60 text-vt-green'
                  : 'border-transparent text-vt-muted hover:text-vt-ink'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: ADD TRANSPORTER */}
      {activeTab === 'TRANSPORTER' && (
        <div className="space-y-4">
          <div className="inline-flex rounded-full border border-vt-line bg-vt-surface2 p-0.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => setTransporterMode('EXISTING')}
              className={`rounded-full px-3.5 py-1.5 ${
                transporterMode === 'EXISTING' ? 'bg-vt-green text-white' : 'text-vt-muted'
              }`}
            >
              Select Existing Transporter
            </button>
            <button
              type="button"
              onClick={() => setTransporterMode('NEW')}
              className={`rounded-full px-3.5 py-1.5 ${
                transporterMode === 'NEW' ? 'bg-vt-orange text-white' : 'text-vt-muted'
              }`}
            >
              + Create New Transporter
            </button>
          </div>

          {transporterMode === 'EXISTING' ? (
            <div className="rounded-xl border border-vt-line bg-vt-surface2 p-4 space-y-2">
              <label htmlFor="wz-existing-tenant" className="block text-xs font-bold text-vt-ink">
                Assign Vehicle To Transporter / Client *
              </label>
              <select
                id="wz-existing-tenant"
                value={selectedTenantId || tenants[0]?.id || ''}
                onChange={(e) => setSelectedTenantId(e.target.value)}
                className="vt-pill-input w-full px-3.5 py-2.5 text-xs text-vt-ink"
              >
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.type} · {t.city || 'India'})
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-vt-muted">
                Choose an existing account above, or switch to <b>+ Create New Transporter</b> to onboard a new company with login credentials, timezone, subscription dates, and POI limits.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Username *</label>
                  <input
                    value={tr.username}
                    onChange={(e) => setTr({ ...tr, username: e.target.value })}
                    placeholder="Username"
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                  <p className="mt-0.5 text-[10px] text-vt-muted">Only [ A-z, 0-9, _, -, *, @ ]</p>
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Password *</label>
                  <div className="relative mt-1">
                    <input
                      type={showPwd ? 'text' : 'password'}
                      value={tr.password}
                      onChange={(e) => setTr({ ...tr, password: e.target.value })}
                      placeholder="Min 8 characters"
                      className="vt-pill-input w-full py-2 pl-3 pr-9 text-xs text-vt-ink"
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
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Confirm Password *</label>
                  <div className="relative mt-1">
                    <input
                      type={showConfirmPwd ? 'text' : 'password'}
                      value={tr.confirmPassword}
                      onChange={(e) => setTr({ ...tr, confirmPassword: e.target.value })}
                      placeholder="Confirm Password"
                      className="vt-pill-input w-full py-2 pl-3 pr-9 text-xs text-vt-ink"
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
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Company Name *</label>
                  <input
                    value={tr.companyName}
                    onChange={(e) => setTr({ ...tr, companyName: e.target.value })}
                    placeholder="Company Name"
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Timezone *</label>
                  <select
                    value={tr.timezone}
                    onChange={(e) => setTr({ ...tr, timezone: e.target.value })}
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  >
                    <option value="Asia/Kolkata">(GMT+5:30) Asia/Kolkata</option>
                    <option value="UTC">(GMT+0:00) UTC</option>
                    <option value="Asia/Dubai">(GMT+4:00) Asia/Dubai</option>
                    <option value="Asia/Singapore">(GMT+8:00) Asia/Singapore</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Inactive Time (hrs) *</label>
                  <select
                    value={tr.inactiveTimeHours}
                    onChange={(e) => setTr({ ...tr, inactiveTimeHours: e.target.value })}
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  >
                    {['6', '12', '24', '48', '72'].map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Language *</label>
                  <select
                    value={tr.defaultLanguage}
                    onChange={(e) => setTr({ ...tr, defaultLanguage: e.target.value as 'en' | 'hi' | 'ta' })}
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  >
                    <option value="en">English</option>
                    <option value="hi">Hindi</option>
                    <option value="ta">Tamil</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">
                    Name <span className="font-normal text-vt-muted">(Optional)</span>
                  </label>
                  <input
                    value={tr.contactName}
                    onChange={(e) => setTr({ ...tr, contactName: e.target.value })}
                    placeholder="Contact Person"
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-vt-ink">
                    Email <span className="font-normal text-vt-muted">(Optional)</span>
                  </label>
                  <input
                    type="email"
                    value={tr.email}
                    onChange={(e) => setTr({ ...tr, email: e.target.value })}
                    placeholder="Email"
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">
                    Phone <span className="font-normal text-vt-muted">(Optional)</span>
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={tr.phone}
                    onChange={(e) => setTr({ ...tr, phone: sanitizePhoneInput(e.target.value) })}
                    placeholder="10-digit mobile"
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">
                    Address <span className="font-normal text-vt-muted">(Optional)</span>
                  </label>
                  <input
                    value={tr.address}
                    onChange={(e) => setTr({ ...tr, address: e.target.value })}
                    placeholder="Address"
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Subscription Start Date *</label>
                  <input
                    type="date"
                    value={tr.subscriptionStartDate}
                    onChange={(e) => setTr({ ...tr, subscriptionStartDate: e.target.value })}
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Subscription Due Date *</label>
                  <input
                    type="date"
                    value={tr.subscriptionDueDate}
                    onChange={(e) => setTr({ ...tr, subscriptionDueDate: e.target.value })}
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">
                    Subscription Extend Date <span className="font-normal text-vt-muted">(Optional)</span>
                  </label>
                  <input
                    type="date"
                    value={tr.subscriptionExtendDate}
                    onChange={(e) => setTr({ ...tr, subscriptionExtendDate: e.target.value })}
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">
                    Subscription Expiry Count <span className="font-normal text-vt-muted">(Optional)</span>
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={365}
                    value={tr.subscriptionExpiryCount}
                    onChange={(e) => setTr({ ...tr, subscriptionExpiryCount: e.target.value })}
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Max Radius For Nearest POI (Km)</label>
                  <input
                    type="number"
                    min={0.05}
                    step="0.1"
                    placeholder="e.g. 2"
                    value={tr.nearestPoiRadiusKm}
                    onChange={(e) => setTr({ ...tr, nearestPoiRadiusKm: e.target.value })}
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Min Distance For Address (Km)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.05"
                    placeholder="e.g. 0.1"
                    value={tr.minAddressDistanceKm}
                    onChange={(e) => setTr({ ...tr, minAddressDistanceKm: e.target.value })}
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">
                    Data Restriction (Days) <span className="font-normal text-vt-muted">(Optional)</span>
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    placeholder="e.g. 180"
                    value={tr.dataRestrictionDays}
                    onChange={(e) => setTr({ ...tr, dataRestrictionDays: e.target.value })}
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Account Tier</label>
                  <select
                    value={tr.type}
                    onChange={(e) => setTr({ ...tr, type: e.target.value as typeof tr.type })}
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  >
                    <option value="CLIENT">Client / Transporter</option>
                    <option value="PERSONAL">Personal Owner</option>
                    <option value="SUB_DEALER">Sub-Dealer</option>
                    <option value="DEALER">Dealer</option>
                    <option value="RESELLER">Reseller</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-bold text-vt-ink">City</label>
                    <input
                      value={tr.city}
                      onChange={(e) => setTr({ ...tr, city: e.target.value })}
                      placeholder="City"
                      className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-vt-ink">State</label>
                    <input
                      value={tr.state}
                      onChange={(e) => setTr({ ...tr, state: e.target.value })}
                      placeholder="State"
                      className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2 border-t border-vt-line pt-3 text-xs font-semibold text-vt-ink">
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={tr.active} onChange={(e) => setTr({ ...tr, active: e.target.checked })} className="accent-[#0e7a3d]" />
                  Active
                </label>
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
                  Should vehicle become inactive after subscription expires
                </label>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: TRANSPORTER ACCESS MANAGE */}
      {activeTab === 'ACCESS' && (
        <div className="space-y-3">
          <p className="text-xs text-vt-muted">
            {transporterMode === 'NEW'
              ? 'Select which VandeTrack permissions the newly created transporter login should receive:'
              : 'Permissions below apply when creating a new transporter account.'}
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {AUTHORITY_OPTIONS.map((opt) => {
              const allowed = canGrant(opt.key);
              const checked = authorities.includes(opt.key);
              return (
                <label
                  key={opt.key}
                  className={`flex items-start gap-2.5 rounded-xl border border-vt-line bg-vt-surface2 p-3 text-xs ${
                    allowed ? 'cursor-pointer hover:border-vt-green' : 'cursor-not-allowed opacity-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={!allowed}
                    checked={checked}
                    onChange={(e) =>
                      setAuthorities((prev) =>
                        e.target.checked ? [...new Set([...prev, opt.key])] : prev.filter((a) => a !== opt.key)
                      )
                    }
                    className="mt-0.5 accent-[#0e7a3d]"
                  />
                  <div>
                    <div className="font-bold text-vt-ink">{opt.label}</div>
                    <div className="text-[11px] text-vt-muted">{opt.desc}</div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: ADD DEVICE */}
      {activeTab === 'DEVICE' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="text-[11px] font-bold text-vt-ink">IMEI Number (15 digits) *</label>
              <input
                value={dev.imei}
                onChange={(e) => setDev({ ...dev, imei: e.target.value.replace(/\D/g, '').slice(0, 15) })}
                placeholder="860000000001234"
                className="vt-pill-input mt-1 w-full px-3 py-2 font-mono text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Protocol (Hardware Port) *</label>
              <select
                value={dev.protocol}
                onChange={(e) => {
                  const proto = e.target.value as 'AIS140' | 'GT06';
                  setDev({
                    ...dev,
                    protocol: proto,
                    isAis140: proto === 'AIS140',
                    hasNavic: proto === 'AIS140',
                    deviceModel: proto === 'AIS140' ? 'VandeTrack VT-140 (AIS-140)' : 'Concox GT06N',
                  });
                }}
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              >
                <option value="AIS140">AIS-140 / NavIC (TCP :5170)</option>
                <option value="GT06">Concox / GT06 / Wetrack (TCP :5023)</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Device Model</label>
              <input
                value={dev.deviceModel}
                onChange={(e) => setDev({ ...dev, deviceModel: e.target.value })}
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">M2M SIM Number *</label>
              <input
                inputMode="numeric"
                maxLength={22}
                value={dev.simNumber}
                onChange={(e) => setDev({ ...dev, simNumber: sanitizeDigitsInput(e.target.value, 22) })}
                placeholder="10–22 digit SIM / MSISDN"
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">SIM Provider</label>
              <select
                value={dev.simProvider}
                onChange={(e) =>
                  setDev({
                    ...dev,
                    simProvider: e.target.value,
                    simApn: APN_BY_PROVIDER[e.target.value] || dev.simApn,
                  })
                }
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              >
                {['Airtel IoT', 'Jio', 'Vi', 'BSNL'].map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">SIM APN</label>
              <input
                value={dev.simApn}
                onChange={(e) => setDev({ ...dev, simApn: e.target.value })}
                className="vt-pill-input mt-1 w-full px-3 py-2 font-mono text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">VTS Serial Number</label>
              <input
                value={dev.vtsNumber}
                onChange={(e) => setDev({ ...dev, vtsNumber: e.target.value })}
                placeholder="Optional serial / VTS #"
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">eSIM ICCID</label>
              <input
                value={dev.iccid}
                onChange={(e) => setDev({ ...dev, iccid: e.target.value })}
                placeholder="Optional 19–20 digit ICCID"
                className="vt-pill-input mt-1 w-full px-3 py-2 font-mono text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">SOS Panic Buttons</label>
              <input
                type="number"
                min={1}
                max={8}
                value={dev.sosCount}
                onChange={(e) => setDev({ ...dev, sosCount: e.target.value })}
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-3 rounded-xl bg-vt-orangeSoft px-3.5 py-2.5 text-xs font-bold text-[#9a4600] dark:text-[#ffb066]">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input type="checkbox" checked={dev.isAis140} onChange={(e) => setDev({ ...dev, isAis140: e.target.checked })} className="accent-[#f2790d]" />
              AIS-140 Certified Dual-IP Stream
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input type="checkbox" checked={dev.hasNavic} onChange={(e) => setDev({ ...dev, hasNavic: e.target.checked })} className="accent-[#f2790d]" />
              IRNSS / NavIC Enabled
            </label>
          </div>
          <p className="text-[11px] text-vt-muted">
            Point hardware to <b>TCP :{dev.protocol === 'AIS140' ? '5170' : '5023'}</b>. Only real <b>AIS-140</b> &amp; <b>GT06</b> protocols are accepted.
          </p>
        </div>
      )}

      {/* TAB 4: ADD SENSOR DETAILS */}
      {activeTab === 'SENSOR' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Fuel Tank Capacity (Liters)</label>
              <input
                type="number"
                min={0}
                max={5000}
                value={sen.fuelCapacity}
                onChange={(e) => setSen({ ...sen, fuelCapacity: e.target.value })}
                placeholder="e.g. 120"
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Ignition Polarity</label>
              <select
                value={sen.ignitionPolarity}
                onChange={(e) => setSen({ ...sen, ignitionPolarity: e.target.value })}
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              >
                <option value="ACTIVE_HIGH">Active High (Normal)</option>
                <option value="INVERTED">Inverted</option>
              </select>
            </div>
            {sen.tempSensor && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Temp Min (°C)</label>
                  <input
                    type="number"
                    value={sen.tempMinC}
                    onChange={(e) => setSen({ ...sen, tempMinC: e.target.value })}
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-vt-ink">Temp Max (°C)</label>
                  <input
                    type="number"
                    value={sen.tempMaxC}
                    onChange={(e) => setSen({ ...sen, tempMaxC: e.target.value })}
                    className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {[
              { key: 'fuelProbe', label: 'Fuel Level Probe / Sensor' },
              { key: 'tempSensor', label: 'Cold-Chain Temp Sensor' },
              { key: 'evBms', label: 'EV / BMS SoC Monitor' },
              { key: 'secondaryEngine', label: 'Secondary Engine / PTO' },
              { key: 'acSensor', label: 'A/C Compressor Sensor' },
              { key: 'doorSensor', label: 'Door Open/Close Sensor' },
            ].map((s) => (
              <label key={s.key} className="flex cursor-pointer items-center gap-2 rounded-xl border border-vt-line bg-vt-surface2 p-3 text-xs font-semibold text-vt-ink">
                <input
                  type="checkbox"
                  checked={Boolean(sen[s.key as keyof typeof sen])}
                  onChange={(e) => setSen({ ...sen, [s.key]: e.target.checked })}
                  className="accent-[#0e7a3d]"
                />
                {s.label}
              </label>
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: ADD VEHICLE */}
      {activeTab === 'VEHICLE' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Vehicle Registration # *</label>
              <input
                value={veh.regNumber}
                onChange={(e) => setVeh({ ...veh, regNumber: e.target.value.toUpperCase() })}
                placeholder="RJ14 VT 9999"
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs uppercase text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Display Alias / Nickname</label>
              <input
                value={veh.alias}
                onChange={(e) => setVeh({ ...veh, alias: e.target.value })}
                placeholder="NH-48 Container 09"
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Vehicle Category *</label>
              <select
                value={veh.category}
                onChange={(e) => setVeh({ ...veh, category: e.target.value })}
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              >
                {['TRUCK', 'CAR', 'BIKE', 'BUS', 'SCHOOL_BUS', 'EV', 'CAB', 'TEMP_VAN'].map((c) => (
                  <option key={c} value={c}>
                    {c.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Group / Fleet Name</label>
              <input
                value={veh.groupName}
                onChange={(e) => setVeh({ ...veh, groupName: e.target.value })}
                placeholder="North Highway"
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Driver Name</label>
              <input
                value={veh.driverName}
                onChange={(e) => setVeh({ ...veh, driverName: e.target.value })}
                placeholder="Optional"
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Driver Phone</label>
              <input
                type="tel"
                inputMode="numeric"
                maxLength={10}
                value={veh.driverPhone}
                onChange={(e) => setVeh({ ...veh, driverPhone: sanitizePhoneInput(e.target.value) })}
                placeholder="10-digit mobile (optional)"
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Initial Odometer (km)</label>
              <input
                type="number"
                min={0}
                value={veh.odometerKm}
                onChange={(e) => setVeh({ ...veh, odometerKm: e.target.value })}
                placeholder="0"
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Overspeed Limit (km/h)</label>
              <input
                type="number"
                min={20}
                max={200}
                value={veh.overspeedLimit}
                onChange={(e) => setVeh({ ...veh, overspeedLimit: e.target.value })}
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">RTO Code</label>
              <input
                value={veh.rtoCode}
                onChange={(e) => setVeh({ ...veh, rtoCode: e.target.value.toUpperCase() })}
                placeholder="e.g. RJ-14"
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs uppercase text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Chassis Number</label>
              <input
                value={veh.chassisNumber}
                onChange={(e) => setVeh({ ...veh, chassisNumber: e.target.value.toUpperCase() })}
                placeholder="Optional"
                className="vt-pill-input mt-1 w-full px-3 py-2 font-mono text-xs uppercase text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Engine Number</label>
              <input
                value={veh.engineNumber}
                onChange={(e) => setVeh({ ...veh, engineNumber: e.target.value.toUpperCase() })}
                placeholder="Optional"
                className="vt-pill-input mt-1 w-full px-3 py-2 font-mono text-xs uppercase text-vt-ink"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-bold text-vt-ink">Plan Term</label>
                <select
                  value={veh.planTerm}
                  onChange={(e) => setVeh({ ...veh, planTerm: e.target.value as typeof veh.planTerm })}
                  className="vt-pill-input mt-1 w-full px-2 py-2 text-xs text-vt-ink"
                >
                  <option value="MONTHLY">Monthly</option>
                  <option value="QUARTERLY">Quarterly</option>
                  <option value="HALF_YEARLY">Half-Yearly</option>
                  <option value="YEARLY">Yearly</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold text-vt-ink">Plan Expiry</label>
                <input
                  type="date"
                  value={veh.planExpiry}
                  onChange={(e) => setVeh({ ...veh, planExpiry: e.target.value })}
                  className="vt-pill-input mt-1 w-full px-2 py-2 text-xs text-vt-ink"
                />
              </div>
            </div>
          </div>
          <p className="rounded-xl border border-vt-line bg-vt-surface2 px-3 py-2 text-[11px] text-vt-muted">
            Status starts honestly as <b>NO_DATA</b> (awaiting first GPS fix) and switches to live <b>MOVING / IDLE / PARKED</b> automatically as soon as the AIS-140 / GT06 device sends its first valid packet.
          </p>
        </div>
      )}

      {/* TAB 6: PAYMENT DETAILS (OPTIONAL) */}
      {activeTab === 'PAYMENT' && (
        <div className="space-y-3">
          <p className="text-xs text-vt-muted">
            Leave <b>Invoice Amount</b> blank to skip invoicing. Fill an amount to generate a real GST invoice linked to this vehicle.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Invoice Amount (₹ Subtotal)</label>
              <input
                type="number"
                min={0}
                value={pay.amountInr}
                onChange={(e) => setPay({ ...pay, amountInr: e.target.value })}
                placeholder="e.g. 2500"
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">GST %</label>
              <input
                type="number"
                min={0}
                max={28}
                value={pay.gstPct}
                onChange={(e) => setPay({ ...pay, gstPct: e.target.value })}
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Payment Status</label>
              <select
                value={pay.status}
                onChange={(e) => setPay({ ...pay, status: e.target.value as typeof pay.status })}
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              >
                <option value="PENDING">PENDING</option>
                <option value="PAID">PAID</option>
                <option value="PARTIAL">PARTIAL</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Payment Mode</label>
              <select
                value={pay.paymentMode}
                onChange={(e) => setPay({ ...pay, paymentMode: e.target.value as typeof pay.paymentMode })}
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              >
                <option value="PENDING">Pending</option>
                <option value="RAZORPAY_UPI">Razorpay UPI</option>
                <option value="NEFT">NEFT / IMPS</option>
                <option value="CARD">Card</option>
                <option value="CASH_TECH">Cash (Technician)</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Reference / UTR #</label>
              <input
                value={pay.paymentRef}
                onChange={(e) => setPay({ ...pay, paymentRef: e.target.value })}
                placeholder="Optional UTR / receipt #"
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-vt-ink">Due Date</label>
              <input
                type="date"
                value={pay.dueDate}
                onChange={(e) => setPay({ ...pay, dueDate: e.target.value })}
                className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink"
              />
            </div>
          </div>
          {grandTotal > 0 && (
            <div className="rounded-xl bg-vt-greenSoft px-3.5 py-2 text-xs font-bold text-vt-green">
              Subtotal {formatInr(subtotal)} + GST ({gstPctNum}%) {formatInr((subtotal * gstPctNum) / 100)} ={' '}
              Total Payable {formatInr(grandTotal)}
            </div>
          )}
        </div>
      )}

      {/* TAB 7: CUSTOM FIELDS (OPTIONAL) */}
      {activeTab === 'CUSTOM' && (
        <div className="space-y-3">
          <p className="text-xs text-vt-muted">Add any extra fleet metadata (Permit #, Cost Center, Route Code, Branch, etc.).</p>
          <div className="space-y-2">
            {customFields.map((cf, idx) => (
              <div key={idx} className="flex gap-2">
                <input
                  placeholder="Field Name (e.g. Branch)"
                  value={cf.key}
                  onChange={(e) =>
                    setCustomFields((prev) => prev.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r)))
                  }
                  className="vt-pill-input flex-1 px-3 py-2 text-xs text-vt-ink"
                />
                <input
                  placeholder="Value (e.g. Jaipur West)"
                  value={cf.value}
                  onChange={(e) =>
                    setCustomFields((prev) => prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)))
                  }
                  className="vt-pill-input flex-1 px-3 py-2 text-xs text-vt-ink"
                />
                {customFields.length > 1 && (
                  <button
                    type="button"
                    aria-label="Remove custom field"
                    onClick={() => setCustomFields((prev) => prev.filter((_, i) => i !== idx))}
                    className="rounded-full p-2 text-vt-muted hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setCustomFields((prev) => [...prev, { key: '', value: '' }])}
            className="inline-flex items-center gap-1 rounded-full border border-vt-line bg-vt-surface2 px-3.5 py-1.5 text-xs font-bold text-vt-ink hover:border-vt-green"
          >
            <Plus className="h-3.5 w-3.5" /> Add Custom Field
          </button>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Footer matching TrackoBit layout: Skip | Reset | Save */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-vt-line pt-3">
        <span className="text-[11px] font-semibold text-vt-muted">
          Step {tabIndex + 1} of {WIZARD_TABS.length}
        </span>
        <div className="flex items-center gap-2">
          {tabIndex < WIZARD_TABS.length - 1 && (
            <button
              type="button"
              onClick={handleSkipNext}
              className="rounded-lg bg-slate-500 px-4 py-2 text-xs font-bold text-white hover:bg-slate-600"
            >
              Skip
            </button>
          )}
          <button
            type="button"
            onClick={handleResetCurrentTab}
            className="rounded-lg bg-slate-600 px-4 py-2 text-xs font-bold text-white hover:bg-slate-700"
          >
            Reset
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveAll()}
            className="rounded-lg bg-vt-green px-5 py-2 text-xs font-bold text-white hover:bg-vt-green2 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
